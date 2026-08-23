export async function executeLocal(input) {
  if (input.items.length === 0) {
    return {
      decision: "no_change",
      summary: "没有新增输入。",
      artifacts: [],
      nextCursor: input.wave.cursor,
    };
  }
  return {
    decision: "wait_user",
    summary: `已整理 ${input.items.length} 条新增输入，等待确认下一步。`,
    artifacts: [{
      kind: "digest",
      content: {
        count: input.items.length,
        titles: input.items.map((item) => item.title),
        sourceUrls: input.items.map((item) => item.sourceUrl),
        contentHashes: input.items.map((item) => item.contentHash),
      },
    }],
    nextCursor: { sequence: input.items.at(-1).sequence },
  };
}
