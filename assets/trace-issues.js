// A sale and a component issue draw from the same finite set of labels.
// A subsequently cancelled or scrapped parent never puts issued pieces back.
// Omitting stockId lets stock allocation scan the whole history only once.
export function* traceIssues(state, stockId) {
  for (const item of state.items || [])
    if (stockId === undefined || item.id === stockId)
      yield* item.traceWithdrawals || [];
  for (const job of state.workOrders || [])
    for (const row of job.materialHistory || [])
      if (
        row.kind === "consume" &&
        (stockId === undefined || row.stockId === stockId)
      )
        yield row;
  for (const sale of state.customerOrders || [])
    for (const event of sale.history || [])
      for (const row of event.tracePicks || [])
        if (stockId === undefined || row.stockId === stockId) yield row;
}
