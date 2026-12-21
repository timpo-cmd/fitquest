// FitQuest sync seam (NOT active – the app is local-only). Owner: Architect.
// A future server sync only needs to implement an adapter and pass it to createSync().
//
// Adapter interface:
//   async push({ deviceId, changes })   -> { ackSeq }        changes = outbox entries + current record/value
//   async pull({ deviceId, cursor })    -> { changes, cursor } remote changes to merge (last-write-wins on updatedAt)
//
// Every record already carries id / createdAt / updatedAt / rev / deletedAt (tombstone), and every
// non-local write is in store.outbox() (compacted: latest change per record), so nothing in the
// modules has to change when sync is added.

export function createSync({ store, adapter = null }) {
  function pendingChanges() {
    return store.outbox().map((c) => {
      if (c.kind === 'collection') {
        const rec = store.collection(c.module, c.name).all({ includeDeleted: true }).find((r) => r.id === c.id) ?? null;
        return { ...c, record: rec };
      }
      if (c.kind === 'doc') return { ...c, value: store.doc(c.module, c.name).meta() };
      return c;
    });
  }

  return {
    enabled: () => !!adapter,
    pendingCount: () => store.outbox().length,
    pendingChanges,
    async run() {
      if (!adapter) return { status: 'local-only', pending: store.outbox().length };
      const { deviceId } = store.meta();
      const changes = pendingChanges();
      if (changes.length) {
        const { ackSeq } = await adapter.push({ deviceId, changes });
        store.ackOutbox(ackSeq);
      }
      // pull/merge is implemented together with the server (see docs/CONTRACT.md -> Sync).
      return { status: 'ok', pushed: changes.length };
    },
  };
}
