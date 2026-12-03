// Explanations keyed by real line numbers in ARIESRecoveryManager.java.
// ex: [from, to, text]. provided: line ranges the skeleton gave you.
const FN = {
logPageWrite: {
  task: 'Task 2 · forward processing', title: 'logPageWrite',
  sum: 'The buffer manager calls this right before a transaction changes bytes on a page. It writes the update record that describes the change, links it into the transaction\'s chain, and marks the page dirty if it isn\'t already.',
  provided: [[243,247]],
  ex: [
    [243,245,'The signature is given. You get the transaction, the page, where in the page the write starts, and two byte arrays: the bytes before the write and the bytes after it. Both are needed: "after" lets redo reapply the change, "before" lets undo reverse it.'],
    [246,247,'Provided asserts. The two arrays are the same length, and the change is at most half a page, so a single update record (which holds both arrays) always fits in one log page.'],
    [251,251,'Look up this transaction\'s entry in the transaction table. The entry holds lastLSN, the head of the transaction\'s record chain, which the new record has to point back to.'],
    [252,252,'Build the update record. Its third argument, entry.lastLSN, becomes the record\'s prevLSN. That is what links this record into the transaction\'s backward chain: newest record points to the one before it. If this is the transaction\'s first record, lastLSN is 0, so prevLSN is 0, which is how undo later knows it has reached the start.'],
    [253,253,'Append to the log. appendToLog gives the record its LSN and returns it. At this point the record is only in the in-memory log tail, not necessarily on disk. That is fine: WAL only requires it to be on disk before the page is, and the buffer manager\'s pageFlushHook flushes the log up to the page\'s pageLSN before writing the page.'],
    [254,254,'Advance lastLSN to the new record. The next record this transaction writes will use this as its prevLSN. This is the universal pattern: prevLSN = lastLSN, append, lastLSN = new LSN.'],
    [255,255,'Mark the page dirty with recLSN = this LSN, but only if it is not already in the DPT. recLSN must be the FIRST record that dirtied the page since it was last flushed. If a later write replaced it, redo would start scanning too late and could skip an earlier change that never made it to disk. Try the "put instead of putIfAbsent" break toggle in the simulator to watch exactly that happen.'],
    [256,256,'Return the LSN. The caller stamps it on the page as its pageLSN, which is what redo later compares against to tell whether the page already contains this change.']
  ],
  points: ['Builds an UpdatePageLogRecord with prevLSN = the entry\'s lastLSN, storing before and after bytes','Appends it and gets the LSN back','Advances lastLSN to the new LSN','putIfAbsent into the DPT so recLSN stays the first dirtier','Returns the LSN, which becomes the page\'s pageLSN'],
  qs: [
    ['Why putIfAbsent and not put?','recLSN has to be the LSN of the first record that dirtied the page since its last flush. Redo starts at the smallest recLSN, and anything below a page\'s recLSN is assumed to be on disk already. If a later write overwrote the entry, recLSN would move forward, redo could start after an earlier change to that page, and that change would be lost even though it never reached disk.'],
    ['Why does the record store both before and after bytes?','After bytes are what redo writes to reapply the change (needed because of NO-FORCE: committed changes may not be on disk). Before bytes are what undo writes to reverse it (needed because of STEAL: uncommitted changes may already be on disk).'],
    ['You don\'t flush the log here. Isn\'t that a WAL violation?','No. WAL only says the record has to reach disk before the page does. When the buffer manager evicts or flushes the page, it calls pageFlushHook(pageLSN), which flushes the log up to that LSN first. Flushing on every write would be correct but slow.'],
    ['What is the return value used for?','It becomes the page\'s pageLSN. During redo, if pageLSN ≥ a record\'s LSN, the page already contains that change and the record is skipped.'],
    ['What if this is the transaction\'s first write?','Its lastLSN is 0, so the record\'s prevLSN is 0. That 0 is the end-of-chain marker that rollback and restartUndo stop at.']
  ]
},
commit: {
  task: 'Task 1 · forward processing', title: 'commit',
  sum: 'Writes the commit record, forces the log to disk so the commit is durable, and moves the transaction to COMMITTING. It does not end the transaction; end() does that afterwards.',
  provided: [[93,94]],
  ex: [
    [97,97,'Get the transaction\'s entry so the commit record can link to its newest record.'],
    [98,98,'Build the commit record with prevLSN = lastLSN. Same pattern as every other record.'],
    [99,99,'Append it. The record is now in the in-memory log buffer only. A crash right now would lose it.'],
    [100,100,'Advance lastLSN to the commit record, so the End record that end() writes later links to it.'],
    [101,101,'The key line. flushToLSN(num) forces the log to disk up to and including the commit record, and therefore every earlier record of this transaction as well. Only after this returns can we tell the user "committed". That is durability. Data pages are deliberately not flushed (NO-FORCE): redo can rebuild them from the log, which is now safely on disk.'],
    [102,102,'Status becomes COMMITTING, not COMPLETE, because the End record has not been written yet. If we crash here, analysis sees the commit record, marks the transaction COMMITTING, and finishes it by writing the End record.'],
    [103,103,'Return the commit record\'s LSN.']
  ],
  points: ['Commit record with prevLSN = lastLSN, append, advance lastLSN','flushToLSN(num) before returning: durability','Status COMMITTING, not COMPLETE: end() still has to run','No data pages flushed (NO-FORCE)'],
  qs: [
    ['Why flush in commit?','Durability. Once commit returns, the user has been told the transaction committed, so a crash must not lose it. Flushing the log up to the commit record puts the commit and all of the transaction\'s earlier records on disk. Recovery can then redo any change that didn\'t reach the data pages.'],
    ['Why not flush the data pages too?','That would be FORCE, which is slow: random writes to every page the transaction touched. With the log on disk, redo can rebuild those pages, so one sequential log write is enough.'],
    ['Why COMMITTING and not COMPLETE?','The transaction isn\'t finished until end() writes the End record and removes it from the table. COMMITTING says "the decision is durable, cleanup is pending".'],
    ['What happens if the system crashes after appendToLog but before the flush?','The commit record is lost. On restart, analysis never sees it, so the transaction looks RUNNING and gets aborted. That is correct, because commit never returned, so nobody was told it committed. Try the "no flush in commit" toggle: commit returns and the crash still throws it away, which is the actual bug.']
  ]
},
abort: {
  task: 'Task 1 · forward processing', title: 'abort',
  sum: 'Records the decision to abort and sets status ABORTING. It undoes nothing; the rollback happens in end().',
  provided: [[117,118]],
  ex: [
    [119,119,'Get the transaction\'s entry.'],
    [120,120,'Abort record with prevLSN = lastLSN.'],
    [121,121,'Append it and get its LSN.'],
    [122,122,'Advance lastLSN to the abort record. When end() rolls back, rollbackToLSN fetches this record first; it isn\'t undoable, so the walk steps to its prevLSN, the transaction\'s last real change.'],
    [123,123,'Status ABORTING. This is what end() checks to decide whether it needs to roll back.'],
    [124,124,'Return the abort record\'s LSN. Note what is missing: no flush. A lost abort record is harmless, because the transaction would simply look RUNNING after a crash, and recovery aborts every RUNNING transaction anyway.']
  ],
  points: ['Abort record linked by prevLSN, append, advance lastLSN','Status ABORTING','No rollback here: end() does it','No flush needed, and why'],
  qs: [
    ['Does abort undo anything?','No. The spec says calling abort should not perform any rollbacks. It only records the decision. end() sees status ABORTING and calls rollbackToLSN(transNum, 0).'],
    ['Why no flush, when commit flushes?','If the abort record is lost in a crash, the transaction just appears RUNNING. Analysis turns every RUNNING transaction into RECOVERY_ABORTING and undo rolls it back, which is the same outcome. With commit, losing the record changes the outcome, so it has to be durable.'],
    ['What is the difference between ABORTING and RECOVERY_ABORTING?','ABORTING is set during normal operation and is rolled back by end(). RECOVERY_ABORTING is set during restart and is rolled back by restartUndo. Analysis translates ABORTING into RECOVERY_ABORTING, because after a crash nobody is going to call end().']
  ]
},
end: {
  task: 'Task 1 · forward processing', title: 'end',
  sum: 'Finishes a transaction. If it is aborting, it rolls back every change first. Then it writes the End record, marks the transaction COMPLETE and removes it from the transaction table.',
  provided: [[139,140]],
  ex: [
    [142,142,'Get the entry. Note this reference stays valid even after rollbackToLSN changes entry.lastLSN, because rollbackToLSN modifies the same object.'],
    [144,146,'If the transaction is aborting, undo everything it did. The target is LSN 0 because every real record has an LSN above 0, and the transaction\'s first record has prevLSN 0, so the walk ends exactly when it runs off the start of the chain. A committing transaction skips this; its changes stay.'],
    [148,148,'Build the End record AFTER the rollback, on purpose. The rollback appended CLRs and moved entry.lastLSN forward to the newest CLR. The End record must link to that newest CLR, so the chain stays complete. If it were built before the rollback it would point at the Abort record, and the CLRs would come after the End record in the log.'],
    [149,150,'Append the End record and advance lastLSN (the entry is about to be removed, but keeping the pattern consistent costs nothing).'],
    [151,151,'Status COMPLETE: nothing more to do for this transaction.'],
    [152,152,'Remove it from the transaction table. A checkpoint taken after this point won\'t list it, and analysis won\'t consider it.'],
    [153,153,'Return the End record\'s LSN.']
  ],
  points: ['If ABORTING, rollbackToLSN(transNum, 0): why 0','End record built after rollback so it links to the last CLR','Status COMPLETE, remove from transaction table'],
  qs: [
    ['Why roll back to 0?','Every real log record has an LSN greater than 0 (LSN 0 is the master record), and a transaction\'s first record has prevLSN 0. Rolling back "to 0" therefore undoes every record in the chain and stops when it walks off the start.'],
    ['Why build the End record after the rollback?','The rollback appends CLRs and moves lastLSN forward. The End record\'s prevLSN has to be the newest CLR. Built earlier, it would point at the abort record, and the log would show CLRs for a transaction that had already ended. Analysis would then see those CLRs after the End and resurrect the transaction.'],
    ['What does end do for a committing transaction?','Only the second half: End record, COMPLETE, remove. The commit was already made durable by commit().'],
    ['Why remove from the transaction table?','The table tracks transactions that are still active. Leaving a finished one would make checkpoints list it and analysis treat it as alive.']
  ]
},
rollbackToLSN: {
  task: 'Helper · used by end and rollbackToSavepoint', title: 'rollbackToLSN',
  sum: 'Undoes every change this transaction made strictly after a given LSN, newest first, writing a CLR for each undo and applying it. Walks the chain backwards using undoNextLSN when it meets a CLR and prevLSN otherwise.',
  provided: [[173,179]],
  ex: [
    [173,179,'Provided by the skeleton. It fetches the transaction\'s newest record. If that record is a CLR, part of the transaction was already undone, so the walk starts at the CLR\'s undoNextLSN instead of the CLR itself. Otherwise it starts at the newest record. orElse(lastRecordLSN) is "use undoNextLSN if present, else the record\'s own LSN".'],
    [182,182,'Keep going while the current LSN is greater than the target. Strictly greater, not ≥: the record AT the target LSN was written before the savepoint was taken (the savepoint stores lastLSN at that moment), so it must stay. With ≥ you would undo one record too many. For end(), the target is 0 and nothing has LSN 0, so the difference only matters for savepoints.'],
    [183,183,'Fetch the record we are currently looking at.'],
    [185,185,'Only some records are undoable: updates, and page/partition allocs and frees. Commit, abort and CLRs are not. CLRs are never undone; that is what guarantees each change is reversed exactly once.'],
    [186,186,'record.undo(...) does NOT change any data. It only builds and returns the CLR. The argument becomes the CLR\'s prevLSN: the CLR is now the transaction\'s newest record, so it must link to the current head of the chain, transactionEntry.lastLSN. The CLR\'s undoNextLSN is set by undo() to this record\'s prevLSN, the next thing that still needs undoing.'],
    [187,188,'Append the CLR and advance lastLSN to it, the universal pattern again. The CLR is logged before it is applied, which is WAL: the description of a change comes before the change.'],
    [189,189,'clr.redo(...) is what actually reverses the change on the page: for an update it writes the before bytes back and sets the page\'s pageLSN to the CLR\'s LSN.'],
    [192,196,'Step backwards. If the record we just looked at has an undoNextLSN (it is a CLR from an earlier rollback), jump to it: everything between it and its undoNextLSN was already undone. Otherwise follow prevLSN to the transaction\'s previous record. This is the nested-rollback case from testNestedRollback: rollback to a savepoint wrote CLRs, the transaction did more work, then aborted; the abort\'s rollback reaches those old CLRs and jumps over what they already reversed.']
  ],
  points: ['Starts at newest record, or its undoNextLSN if it is a CLR (provided)','Loop while currentLSN > LSN, strictly greater, and why','undo() only builds the CLR; prevLSN argument = lastLSN','Append CLR, advance lastLSN, then clr.redo() applies the change','Next = undoNextLSN if present, else prevLSN'],
  qs: [
    ['What does record.undo() do?','It builds the compensation log record and returns it. It changes no data. The argument becomes the CLR\'s prevLSN. Calling clr.redo() is what actually applies the reverse change to the page.'],
    ['Why write CLRs at all? Why not just restore the bytes?','If the system crashes in the middle of a rollback, recovery has to know what was already undone. Redo replays the CLRs (restoring the state at the crash), and undo follows their undoNextLSN past the work they cover, so every change is undone exactly once and never twice.'],
    ['Why > and not ≥?','The savepoint stores the transaction\'s lastLSN when SAVEPOINT ran. The record at that LSN happened before the savepoint and must survive. With ≥ the loop would undo it too. The "≥" break toggle with the savepoint preset shows P1 being reverted even though it was written before the savepoint.'],
    ['When does the loop meet a CLR in the middle of the chain?','Nested rollback: the transaction rolled back to a savepoint (writing CLRs), did more work, then aborted. Walking back from the abort, it reaches the old CLRs. They are not undoable, and their undoNextLSN jumps straight past the records they already reversed.'],
    ['Why pass transactionEntry.lastLSN to undo, not currentLSN?','The CLR is a new record appended at the end of the log, so its prevLSN is the transaction\'s current newest record (lastLSN). currentLSN is the record being undone, which is somewhere in the middle of the chain. Its prevLSN goes into the CLR\'s undoNextLSN instead.'],
    ['Are CLRs undoable?','No. isUndoable() is false for them. Undoing an undo would re-apply the original change, which is exactly what a rollback must not do.']
  ]
},
rollbackToSavepoint: {
  task: 'Task 3 · savepoints', title: 'rollbackToSavepoint',
  sum: 'Undoes everything the transaction did after the named savepoint, by calling rollbackToLSN with the LSN the savepoint stored. The transaction stays RUNNING.',
  provided: [[425,431]],
  ex: [
    [425,431,'Provided. A savepoint is a bookmark: savepoint(name) stored the transaction\'s lastLSN under that name. getSavepoint(name) reads it back. The comment states the rule: changes strictly after the record at that LSN are undone.'],
    [434,434,'Your line. Undoing everything after the savepoint LSN is exactly what rollbackToLSN does, so delegate to it. Unlike abort/end, the status does not change: the transaction stays RUNNING and can keep working, commit, or abort later.']
  ],
  points: ['A savepoint is name → lastLSN at the time it was taken','One call: rollbackToLSN(transNum, savepointLSN)','Status stays RUNNING, unlike abort'],
  qs: [
    ['What is a savepoint?','A named bookmark inside a transaction: the transaction\'s lastLSN at the moment SAVEPOINT ran. SQL: SAVEPOINT pomelo; ROLLBACK TO SAVEPOINT pomelo; RELEASE SAVEPOINT pomelo. Names are per transaction.'],
    ['How is this different from abort?','Abort ends the transaction: status ABORTING, then end() rolls back to 0 and writes End. Rolling back to a savepoint undoes only part of the work, and the transaction stays RUNNING.'],
    ['What if the transaction later aborts?','end() calls rollbackToLSN(transNum, 0). The walk reaches the CLRs this savepoint rollback wrote, and their undoNextLSN skips the records they already undid. Nothing is undone twice.'],
    ['Why reuse rollbackToLSN instead of writing a loop?','It is the same operation with a different stopping point, and reusing it means the CLR and undoNextLSN logic exists in one place.']
  ]
},
checkpoint: {
  task: 'Task 4 · checkpoints', title: 'checkpoint',
  sum: 'Writes a fuzzy checkpoint: a Begin record, then as many End records as needed to hold a copy of the DPT and the transaction table, then flushes and points the master record at the Begin.',
  provided: [[451,458],[489,498]],
  ex: [
    [451,458,'Provided. Write the BeginCheckpoint record and remember its LSN; the master record will point to it at the end. Then two empty maps that will become the contents of the next EndCheckpoint record.'],
    [462,462,'Copy the DPT\'s keys into a list so a plain index loop can walk them. (The DPT is a ConcurrentHashMap and other transactions keep running during a fuzzy checkpoint.)'],
    [463,464,'Before adding each page, ask: would the record still fit in one page with ONE MORE DPT entry? That is the + 1. fitsInOneRecord checks 5 header bytes + 16 bytes per DPT entry + 17 bytes per transaction entry ≤ 4096.'],
    [465,466,'If it would not fit, the current maps are full: wrap them in an EndCheckpoint record and append it.'],
    [467,468,'Start new, empty maps rather than calling .clear(). The EndCheckpoint record you just built holds a reference to that exact map object. In RookieDB, appendToLog turns the record into bytes immediately (LogManager.java line 79, record.toBytes()), so the copy already in the log would survive a clear(); what clear() would empty is the record object itself. A fresh map is still the right choice: it never depends on the log manager having copied the record, and the record object keeps the entries it was built with. If staff ask, give both halves of that answer.'],
    [470,472,'Copy this page\'s recLSN into the current map.'],
    [475,477,'Same idea for the transaction table, after the DPT is done. The fit check now adds one to the transaction count instead. Because the DPT loop runs first and the maps carry over, the first record holds as many DPT entries as fit, then fills its leftover space with transaction entries.'],
    [478,481,'Full: append and start fresh maps, exactly as above.'],
    [483,486,'Store (status, lastLSN) for this transaction. Analysis uses both: lastLSN so undo knows where the chain starts, status so it knows whether the transaction was committing or aborting.'],
    [489,494,'Provided. The final EndCheckpoint record is always written, even if both maps are empty, so every checkpoint has at least one End. Then flush the log through it.'],
    [496,498,'Provided. Only now rewrite the master record (LSN 0) to point at this checkpoint\'s Begin. Flushing first guarantees the master never points to a checkpoint that is not completely on disk.']
  ],
  points: ['Begin record first; master points to it at the end (provided)','DPT entries first, then transaction entries','fitsInOneRecord(size + 1, …) before each add; append when full','new HashMap<>() rather than .clear(), and why','Transaction entries are (status, lastLSN)','Final End always written; flush before rewriting master (provided)'],
  qs: [
    ['Why can a checkpoint need several End records?','Every log record has to fit in one page (4096 bytes). Each DPT entry takes 16 bytes and each transaction entry 17, so a large DPT or transaction table cannot fit in one record. With 200 DPT entries and 300 transactions you get three: 200 + 52, then 240, then 8.'],
    ['Why new HashMap instead of clear()?','The EndCheckpoint record you just built keeps a reference to that map object, so clear() would empty the record object too. In RookieDB the log is actually safe, because appendToLog serialises the record to bytes immediately (LogManager line 79), but that is an implementation detail of the log manager. A fresh map is correct no matter how the log manager stores records, and it leaves the old record\'s entries untouched.'],
    ['Why size() + 1?','You are asking whether the record would still fit after adding the next entry. Checking the current size would allow one entry too many.'],
    ['What does "fuzzy" mean?','Transactions keep running while the checkpoint is being written. The snapshot can be slightly out of date by the time the End record is written, and records from other transactions can appear between Begin and End. Analysis has to cope with that.'],
    ['Why flush before rewriting the master record?','If the master were updated first and the system crashed before the End records reached disk, restart would begin at a Begin record whose End records were lost, and the DPT and transaction table from before the checkpoint would never be recovered.'],
    ['Why is the last End record always written?','So the checkpoint is complete even when both tables are empty, and so the entries left in the maps after the loops (the "last 8") get written.']
  ]
},
statusRank: {
  task: 'Helper · used by restartAnalysis', title: 'statusRank',
  sum: 'Turns a status into a number for how far along the transaction is, so analysis can tell whether a checkpoint\'s status is newer than what it already knows.',
  provided: [],
  ex: [
    [591,594,'RUNNING is the starting state: rank 0.'],
    [595,597,'COMPLETE is the final state: rank 2.'],
    [598,598,'Everything in between, COMMITTING, ABORTING and RECOVERY_ABORTING, is rank 1. A transaction can only move to a higher rank, never back down. That is the rule the spec states as "running → aborting is a possible transition, but aborting → running is not".']
  ],
  points: ['RUNNING 0, COMMITTING/ABORTING/RECOVERY_ABORTING 1, COMPLETE 2','Statuses only move forward, so a lower checkpoint status is stale'],
  qs: [
    ['Why do you need this?','At an EndCheckpoint record, analysis may already know a newer status from records it scanned after the Begin. The checkpoint\'s snapshot might be older. Comparing ranks keeps the more advanced status and ignores the stale one.'],
    ['Why can COMMITTING and ABORTING share rank 1?','A transaction never moves between them: once it decides to commit or abort, it goes straight to COMPLETE. So the only comparisons that matter are against RUNNING and COMPLETE.']
  ]
},
restartAnalysis: {
  task: 'Task 5 · restart recovery', title: 'restartAnalysis',
  sum: 'Rebuilds the transaction table and DPT from the log, starting at the last checkpoint, then decides which transactions are winners (finish them) and losers (mark them RECOVERY_ABORTING for undo).',
  provided: [[601,610]],
  ex: [
    [601,610,'Provided. Read the master record at LSN 0; it holds the LSN of the last complete checkpoint\'s Begin record. Everything before that point is summarised by the checkpoint, so the scan starts there. endedTransactions will collect transactions whose End record we see.'],
    [613,617,'Scan forward from the Begin checkpoint to the end of the log. For each record, grab its type and LSN.'],
    [619,627,'Any record with a transaction number proves that transaction was alive. If the table doesn\'t have it, create it (newTransaction makes the Transaction object, startTransaction adds the entry, starting as RUNNING). Then set lastLSN to this record. Records arrive oldest to newest, so after the scan lastLSN is the transaction\'s newest record, exactly where undo has to start.'],
    [629,632,'An update or an undo-update (a CLR) may have changed the page in memory without reaching disk, so the page might be dirty. putIfAbsent: if the page is already in the DPT, its earlier recLSN stays, because recLSN is the first record that dirtied it.'],
    [634,637,'Free-page and undo-alloc-page take effect on disk immediately (RookieDB writes them straight through), so after one of these the page is not dirty. Remove it.'],
    [639,643,'A commit record: the commit was flushed, so it is durable. Status COMMITTING. The End record may or may not follow.'],
    [645,649,'An abort record: the transaction was rolling back during normal operation. After a crash nobody will call end(), so mark it RECOVERY_ABORTING, which tells restartUndo to finish the job.'],
    [651,658,'An End record: the transaction is finished. Clean it up, mark COMPLETE, remove it from the table, and remember it in endedTransactions so a later EndCheckpoint record can\'t bring it back.'],
    [660,667,'EndCheckpoint, the DPT half: copy every entry with put, so the checkpoint\'s recLSN always wins over anything inferred from the scan. A page dirtied before the Begin record has its true first-dirtier LSN only in the checkpoint; the scan started too late to see it, and any recLSN it inferred from a later update would be too large.'],
    [669,674,'EndCheckpoint, the transaction half. Skip anything in endedTransactions. Because the checkpoint is fuzzy, a transaction can end between the Begin and End records: the snapshot still lists it, but we already saw its End. Without this check it would be re-added as RUNNING and then aborted, undoing a committed transaction.'],
    [675,679,'Add the transaction if the scan hasn\'t seen it yet (it may have done nothing since the Begin record).'],
    [681,687,'Take the checkpoint\'s lastLSN if it is at least as large as ours. If our scan saw newer records, ours is larger and stays.'],
    [689,696,'Update the status only if the checkpoint\'s is more advanced (statusRank). A less advanced status in the checkpoint is just stale. ABORTING is translated to RECOVERY_ABORTING, because the rollback will be done by restart undo, not end().'],
    [702,705,'After the scan, every remaining transaction is RUNNING, COMMITTING or RECOVERY_ABORTING. Copy the keys into a list first, because this loop removes entries; removing from a map while iterating over it directly throws ConcurrentModificationException.'],
    [708,714,'COMMITTING: the commit is durable, only the End record is missing. Finish it: clean up, COMPLETE, write End (prevLSN = lastLSN), remove from the table. These are the winners.'],
    [716,721,'RUNNING: it never committed, so atomicity says it must leave no trace. Mark RECOVERY_ABORTING, write an Abort record, and set lastLSN to it so the undo chain starts there. RECOVERY_ABORTING transactions need nothing here; restartUndo handles them.']
  ],
  points: ['Start at the master record\'s checkpoint; scan forward','Any record with a transNum: add if missing, set lastLSN','Update/undo-update: putIfAbsent; free-page/undo-alloc-page: remove','Commit → COMMITTING, Abort → RECOVERY_ABORTING, End → cleanup, remove, endedTransactions','EndCheckpoint: DPT put (checkpoint wins); skip ended; larger lastLSN; status only if more advanced','After scan: COMMITTING gets End; RUNNING gets Abort and RECOVERY_ABORTING'],
  qs: [
    ['Why start at the checkpoint instead of the beginning of the log?','The checkpoint\'s End records contain the DPT and transaction table as of the checkpoint, which summarises everything earlier. Scanning from the start would give the same answer, just slower.'],
    ['Why does the checkpoint\'s recLSN win (put, not putIfAbsent)?','A page dirtied before the Begin record has its real recLSN in the checkpoint only. If the scan saw a later update to that page before reaching the End record, putIfAbsent would already have inserted that later LSN, and redo would start too late for that page. The checkpoint saw the real table.'],
    ['What is endedTransactions for?','Checkpoints are fuzzy. A transaction can end between Begin and End checkpoint; the snapshot still lists it. Without the set, the EndCheckpoint record would resurrect it as RUNNING, and the post-scan loop would abort a transaction that had already committed. Try it in the fuzzy-checkpoint preset.'],
    ['Why compare status ranks?','Statuses only move forward. If the scan already moved a transaction to RECOVERY_ABORTING and the checkpoint says RUNNING, the checkpoint is stale. Taking it blindly would move the status backwards.'],
    ['Why RECOVERY_ABORTING and not ABORTING?','ABORTING transactions are rolled back by end() in normal operation. RECOVERY_ABORTING marks losers that restartUndo will roll back. Keeping them separate makes it clear which code is responsible.'],
    ['Why do free-page and undo-alloc-page remove the page from the DPT?','Those operations go straight to disk, so the page is effectively flushed and not dirty.'],
    ['Why finish COMMITTING transactions but abort RUNNING ones?','A commit record on disk means the commit is durable; only the End record is missing. A RUNNING transaction never committed, so atomicity requires undoing everything it did.'],
    ['Why copy the keys into a list before the final loop?','The loop removes committed transactions from the table. Removing from a map while iterating it directly throws ConcurrentModificationException; iterating a copy avoids that.']
  ]
},
restartRedo: {
  task: 'Task 6 · restart recovery', title: 'restartRedo',
  sum: 'Repeats history: starting at the oldest change that might be missing from disk, reapplies every change, winners\' and losers\' alike, unless one of three checks proves it is already on disk.',
  provided: [],
  ex: [
    [741,743,'If the DPT is empty, no page can be missing a change, so there is nothing to redo. This also covers an empty log, which the spec warns about (otherwise recLSNs.get(0) would throw).'],
    [745,751,'Find the smallest recLSN. That is the oldest change that might not be on disk; everything earlier is on disk already. A simple min loop over a copied list of the DPT\'s values.'],
    [753,757,'Scan forward from there to the end of the log.'],
    [759,759,'Only redoable records matter. Commit, abort, end and checkpoint records change no data.'],
    [760,766,'Name the categories. Partition records and page-allocation records (alloc page, undo-free page) change disk structure directly and are not tracked by the DPT.'],
    [768,771,'Page-modifying records: update, undo-update (CLR), undo-alloc page and free page. These are the ones the DPT and pageLSN can rule out.'],
    [773,775,'Partition and allocation records: always redo. There is no DPT entry or pageLSN to consult, and redoing them is safe.'],
    [777,781,'Page changes are redone only if all three checks pass. Check 1: the page is in the DPT; if not, it isn\'t dirty, so it was flushed. Check 2: this record\'s LSN ≥ the page\'s recLSN; if it is earlier, it was on disk before the page was last dirtied. These two are free: they only read the DPT.'],
    [782,788,'Check 3 needs the page itself, which may mean disk I/O, so it comes last. fetchPage returns a pinned page. The try/finally guarantees unpin runs even if getPageLSN throws, so the page is never left pinned in the buffer.'],
    [789,791,'If the page\'s pageLSN is below this record\'s LSN, the page does not have this change yet: redo it. If pageLSN ≥ LSN, the page already contains this change or a newer one, so skip it.']
  ],
  points: ['Empty DPT: return','Start at the smallest recLSN, and why','Partition and alloc-page records: always redo','Page changes: in DPT, LSN ≥ recLSN, pageLSN < LSN','Cheap checks first; fetch page last; unpin in finally','Losers are redone too: repeat history'],
  qs: [
    ['Why start at the smallest recLSN?','It is the oldest change that might be missing from disk. Every change before it is guaranteed to be on disk, so there is nothing to redo earlier.'],
    ['What does each of the three checks rule out?','Not in the DPT: the page isn\'t dirty, it was flushed. LSN < recLSN: the change happened before the page was last dirtied, so it was flushed. pageLSN ≥ LSN: the page already has this change or a newer one. Any one failing proves the change is on disk.'],
    ['Why check pageLSN last?','It requires fetching the page, possibly from disk. The other two only look at the in-memory DPT.'],
    ['Why the try/finally around getPageLSN?','fetchPage pins the page. A pinned page can never be evicted, so forgetting to unpin leaks a buffer frame. finally runs whether or not an exception is thrown.'],
    ['Why redo losers\' changes if they will be undone?','Repeat history. After redo the database is exactly what it was at the crash, including CLRs that were written. Undo then works from a known state, writing CLRs against pages whose contents match the log. Skipping losers would leave some of their changes on disk and some not, and undo couldn\'t tell which.'],
    ['Why always redo partition and alloc records?','They are not tracked by the DPT and have no pageLSN to compare, and redoing an allocation that already happened is harmless.'],
    ['What if the DPT is empty?','Return immediately. No page can be missing anything.']
  ]
},
restartUndo: {
  task: 'Task 7 · restart recovery', title: 'restartUndo',
  sum: 'Rolls back every loser in one backwards pass through the log: always handles the largest pending LSN among all aborting transactions next, writing CLRs, until every loser reaches the start of its chain.',
  provided: [],
  ex: [
    [815,824,'toUndo maps each RECOVERY_ABORTING transaction to the next LSN it needs handled, starting at its lastLSN (which analysis set to its Abort record, or its newest record). Built by an index loop over a copy of the table\'s keys.'],
    [826,834,'Each iteration, pick the transaction whose next LSN is the largest. This is a max search over the map. The spec suggests a priority queue (max-heap); the map with a linear scan does the same job with simpler code. Cost: O(n) per step instead of O(log n), where n is the number of aborting transactions, which is small. Always taking the largest LSN means the log is read in one backward sweep instead of jumping back and forth.'],
    [836,838,'Fetch that record and the transaction\'s entry.'],
    [840,845,'If undoable, exactly the same four steps as rollbackToLSN: build the CLR with prevLSN = entry.lastLSN, append it, advance lastLSN, and apply it with clr.redo.'],
    [847,852,'Choose the next LSN for this transaction. A CLR has an undoNextLSN, which jumps past everything already undone; this is what makes a crash during rollback safe. Any other record uses its prevLSN.'],
    [854,860,'Next LSN 0 means the start of the chain has been reached (the first record\'s prevLSN is 0): the transaction is fully undone. Clean up, COMPLETE, write End linked to the last CLR, remove from both the transaction table and toUndo.'],
    [861,863,'Otherwise put the new next LSN back into toUndo, replacing the old one.']
  ],
  points: ['toUndo: each RECOVERY_ABORTING transaction → its lastLSN','Always process the largest LSN: one backward pass','Map + max scan instead of a priority queue, and the tradeoff','Undoable: CLR with prevLSN = lastLSN, append, advance, redo','Next = undoNextLSN or prevLSN; 0 means done: End record, remove'],
  qs: [
    ['Why always pick the largest LSN?','So the log is read once, backwards. Undoing one transaction completely and then the next would jump back and forth through the log, which is random I/O.'],
    ['Why a map instead of a priority queue?','Same logic, simpler code. Finding the max is O(n) instead of O(log n), but n is the number of aborting transactions, which is small. The order of processing is identical.'],
    ['What happens when it reaches a CLR?','CLRs are not undoable, so nothing is written. Next = the CLR\'s undoNextLSN, which skips the records that CLR already reversed.'],
    ['What if the system crashes during undo?','The CLRs written so far are in the log. On the next restart, redo replays them, and undo follows their undoNextLSN pointers, so no change is undone twice and none is missed.'],
    ['Why does next LSN 0 mean done?','A transaction\'s first record has prevLSN 0 and no real record has LSN 0, so 0 means the walk has gone past the first record.'],
    ['How is this related to rollbackToLSN?','Same per-record steps. The difference is that rollbackToLSN walks one transaction, while restartUndo interleaves all losers by LSN.']
  ]
},
restart: {
  task: 'Provided · not written by you', title: 'restart',
  sum: 'Provided by the skeleton. Runs the passes in order: analysis, redo, cleanDPT (drop pages that are not actually dirty in the buffer), undo, then a checkpoint.',
  provided: [[539,547]], ex: [[539,547,'Provided. Analysis → redo → redoComplete = true (from now on, writing a page to disk removes it from the DPT) → cleanDPT → undo → checkpoint. The last two steps are project-specific; lecture ARIES doesn\'t clean the DPT or checkpoint at the end.']],
  points: [], qs: []
}
};
const FN_ORDER = ['logPageWrite','commit','abort','end','rollbackToLSN','rollbackToSavepoint','checkpoint','statusRank','restartAnalysis','restartRedo','restartUndo'];
const GENERAL_QS = [
  ['What is the universal pattern?','Make a record whose prevLSN is the transaction\'s current lastLSN, append it to get its LSN, then set lastLSN to that LSN. Every function that writes a transaction\'s record does this, and it is what builds each transaction\'s backward chain.'],
  ['Why do STEAL and NO-FORCE together need both undo and redo?','STEAL lets the buffer manager write uncommitted changes to disk, so recovery must be able to undo them. NO-FORCE lets a transaction commit before its pages reach disk, so recovery must be able to redo them.'],
  ['What is the difference between lastLSN, pageLSN and recLSN?','lastLSN: per transaction, its newest record. pageLSN: per page, the last record that changed it (stored on the page itself). recLSN: per dirty page, the first record that dirtied it since its last flush (stored in the DPT).']
];
