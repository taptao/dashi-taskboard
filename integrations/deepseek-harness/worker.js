/**
 * Wave Workspace worker: the restricted tool surface a DeepSeek Harness
 * agent gets inside a Wave Run. Each tool body calls back into the Taskboard
 * internal Wave Run API over HTTP, carrying the run token from the
 * environment. The worker owns no taskboard state and no other capabilities —
 * the surrounding cordis.yml composes only the JSON-RPC server, the DeepSeek
 * LLM, the agent spine (workspace context and skills disabled), session
 * persistence, the token meter, and compaction.
 *
 * @module dsh-codex-taskboard/worker
 */

import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'wave-worker'

export const inject = ['tools']

const BASE_URL = process.env.TASKBOARD_WAVE_RUN_URL ?? ''
const RUN_ID = process.env.TASKBOARD_WAVE_RUN_ID ?? ''
const TOKEN = process.env.TASKBOARD_WAVE_RUN_TOKEN ?? ''
const REQUEST_TIMEOUT_MS = 60_000

const STAGES = ['sources', 'signals', 'insights', 'ideas', 'tasks']
const CANDIDATE_KINDS = ['source', 'signal', 'insight', 'idea']
const LINK_RELATIONS = [
  'derived_from', 'supports', 'contradicts', 'merges', 'splits_into',
  'supersedes', 'promotes_to', 'creates_task',
]
const FINISH_DECISIONS = ['request_gate', 'continue', 'no_change', 'complete_wave']

function requireRunConfig() {
  if (!BASE_URL || !RUN_ID || !TOKEN) {
    throw new Error('wave worker is not configured: TASKBOARD_WAVE_RUN_URL, TASKBOARD_WAVE_RUN_ID and TASKBOARD_WAVE_RUN_TOKEN are required')
  }
}

/** Call one Wave Run tool endpoint and return its canonical JSON body. */
async function waveRequest(path, { method = 'GET', body = null } = {}) {
  requireRunConfig()
  const response = await fetch(`${BASE_URL}/api/internal/wave-runs/${RUN_ID}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      ...(body !== null ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  const text = await response.text()
  let data = null
  try {
    data = text === '' ? null : JSON.parse(text)
  } catch {
    data = text
  }
  if (!response.ok) {
    const detail = data?.error?.message ?? data?.error?.code ?? text
    throw new Error(`wave tool failed: ${detail ?? `HTTP ${response.status}`}`)
  }
  return data
}

/** Shared canonical-output projection for every Wave tool. */
function waveOutput(value) {
  return {
    schema: {
      type: 'object',
      additionalProperties: true,
    },
    render: (_args, result) => [{
      type: 'text',
      text: JSON.stringify(result, null, 2),
    }],
    presentationMeta: (_args, result) => ({ raw: JSON.stringify(result) }),
  }
}

function waveTool({ name: toolName, description, parameters, call }) {
  return defineTool({
    name: toolName,
    description,
    parameters,
    output: waveOutput(),
    execute: async (args) => call(args),
    presentCall: (args) => ({
      card: 'generic',
      title: toolName,
      kind: 'other',
      rawInput: args,
    }),
  })
}

/**
 * Register the six Wave tools on `ctx.tools`.
 * @param ctx - registrant context carrying the tool registry.
 */
export function apply(ctx) {
  ctx.tools.register(waveTool({
    name: 'wave_get_context',
    description: 'Get the current Wave Run context: the Stream objective, the five stages, the readable clue inputs, and the prior artifacts of this Stream. Call this first.',
    parameters: {},
    call: async () => {
      const data = await waveRequest('/context')
      return data
    },
  }))

  ctx.tools.register(waveTool({
    name: 'wave_search_artifacts',
    description: 'Search the artifacts this Stream has produced so far. Omit both filters to list every artifact.',
    parameters: {
      q: { type: 'string', description: 'Substring to match against artifact titles and content.' },
      stage: {
        type: 'string',
        enum: STAGES,
        description: 'Restrict results to one stage: sources, signals, insights, ideas or tasks.',
      },
    },
    call: async (args) => {
      const query = new URLSearchParams()
      if (args.q) query.set('q', args.q)
      if (args.stage) query.set('stage', args.stage)
      const suffix = query.size === 0 ? '' : `?${query.toString()}`
      const data = await waveRequest(`/search${suffix}`)
      return { artifacts: data.artifacts ?? [] }
    },
  }))

  ctx.tools.register(waveTool({
    name: 'wave_read_source',
    description: 'Read one full clue input (title, body, tags, source URL) by its id. The ids come from wave_get_context.inputs.',
    parameters: {
      inputId: { type: 'string', required: true, description: 'The clue input id from wave_get_context.' },
    },
    call: async (args) => {
      const data = await waveRequest(`/sources/${encodeURIComponent(args.inputId)}`)
      return { input: data.input }
    },
  }))

  ctx.tools.register(waveTool({
    name: 'wave_emit_artifact',
    description: `Emit one staged artifact for the current Wave: a source (a raw clue you distilled), a signal (a pattern noticed across sources), an insight (an explanation or opportunity), or an idea (a concrete proposal). Each artifact needs a stable clientKey so links can reference it. Ideas worth doing should set requiresGate: true so a human approves them into a task.`,
    parameters: {
      stage: {
        type: 'string',
        required: true,
        enum: STAGES,
        description: 'Which stage this artifact belongs to.',
      },
      kind: {
        type: 'string',
        required: true,
        enum: CANDIDATE_KINDS,
        description: 'source, signal, insight or idea.',
      },
      title: { type: 'string', required: true, description: 'Short, specific title.' },
      content: {
        type: 'object',
        additionalProperties: true,
        required: true,
        description: 'Structured content: summary, evidenceRefs (clientKeys this artifact rests on), uncertainties.',
      },
      clientKey: {
        type: 'string',
        required: true,
        description: 'Stable id you reuse when linking this artifact to others.',
      },
      requiresGate: {
        type: 'boolean',
        description: 'Set true for ideas that need human approval to become tasks.',
      },
    },
    call: async (args) => {
      const data = await waveRequest('/candidates', {
        method: 'POST',
        body: {
          stage: args.stage,
          kind: args.kind,
          title: args.title,
          content: args.content,
          clientKey: args.clientKey,
          ...(args.requiresGate === undefined ? {} : { requiresGate: args.requiresGate }),
        },
      })
      return { candidate: data.candidate }
    },
  }))

  ctx.tools.register(waveTool({
    name: 'wave_link_artifacts',
    description: `Link two artifacts of this Wave by their clientKeys. Relations: derived_from (one came out of the other), supports, contradicts, merges, splits_into, supersedes, promotes_to, creates_task.`,
    parameters: {
      fromKey: { type: 'string', required: true, description: 'The source artifact clientKey.' },
      toKey: { type: 'string', required: true, description: 'The target artifact clientKey.' },
      relation: {
        type: 'string',
        required: true,
        enum: LINK_RELATIONS,
        description: 'How the two artifacts relate.',
      },
    },
    call: async (args) => {
      const data = await waveRequest('/links', {
        method: 'POST',
        body: {
          fromKey: args.fromKey,
          toKey: args.toKey,
          relation: args.relation,
        },
      })
      return { link: data.link }
    },
  }))

  ctx.tools.register(waveTool({
    name: 'wave_finish',
    description: `Finish the current Wave with a decision: request_gate (your ideas need human approval), continue (you need another Wave), no_change (nothing actionable), or complete_wave (the objective is fully resolved). Call this once, last, after all artifacts and links are emitted.`,
    parameters: {
      decision: {
        type: 'string',
        required: true,
        enum: FINISH_DECISIONS,
        description: 'The wave decision.',
      },
      summary: { type: 'string', description: 'What this Wave concluded, in a few sentences.' },
      uncertainties: {
        type: 'array',
        items: { type: 'string' },
        description: 'Open questions the next Wave should look at.',
      },
      nextWaveProposal: {
        type: 'object',
        additionalProperties: true,
        description: 'Optional proposal for the next Wave objective.',
      },
    },
    call: async (args) => {
      const data = await waveRequest('/finish', {
        method: 'POST',
        body: {
          decision: args.decision,
          ...(args.summary === undefined ? {} : { summary: args.summary }),
          ...(args.uncertainties === undefined ? {} : { uncertainties: args.uncertainties }),
          ...(args.nextWaveProposal === undefined ? {} : { nextWaveProposal: args.nextWaveProposal }),
        },
      })
      return { finished: data.run ?? data }
    },
  }))
}
