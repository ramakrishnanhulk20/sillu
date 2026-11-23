# Sillu threat model

Revision 7, 23 November 2026. Revision 1 was written on 2 November, before any contract code, from a
plain description of what the system does with security left out on purpose. Method: the threat
model pass from the Monad Foundation's article on writing secure code with LLMs. Revision 2 followed
a change in TapeOut itself and four design decisions. Revision 3 followed the contract code and added
section D, which says where each contract invariant is upheld and which test shows it. Revision 4
followed the first independent review of the code and of this document, before any of the four
course contracts was deployed. Revision 5 follows a security self-audit that attacked the live
contracts and the relay on forks of X Layer. Revision 6 follows a line-by-line review of the relay
and an independent audit of the contracts and the relay. Revision 7 follows the change to the course
that audit led to.

Section C is the definition of done. Every change to a contract or the server names the invariant
ids it touches and the file and function that upholds each one. Ids are never reused: a removed
invariant keeps its number and says why it went.

The system this describes is in [ARCHITECTURE.md](../../ARCHITECTURE.md).

## What changed since revision 6

The audit of 18 November found one way to get a credential without the work. Each lesson with memory
stored one run, a stored run is public, and a chip with no memory passed the memory-bit lesson by
playing that run's answers back. It found nothing else that gave a pass, a credential or money. A
lesson cannot be edited (G13), so on 23 November the last five lessons were retired and added again
as lessons 17 to 21. No chip but the team's own reference chips had been made for the retired
lessons, so no credential rests on the fault.

1. L2 is new: what the stored runs of a lesson with memory must be, and the check they pass before
   the lesson goes live. The first version of the new counter failed that check, with a counter whose
   top bit ignored reset answering every stored run, and was corrected before it went on chain.
2. O4 is new: the operator hands the LessonBook and the Fab to another contract only when that
   contract can make one change, committed to in advance, and must offer both straight back.
3. G6 states the chance for the new lessons. G17 loses its exception: the register lesson whose
   margin was 1.48 is retired, and its replacement has 1.95.
4. The Fab's BEM ceiling per chip (M6) has headroom now: 2,100,000 against 2,000,128 for the
   dearest chip the course allows, so a small rise in TapeOut's fees does not refuse a large chip.
5. Three non-goals are added: wrong chips nobody listed, what a retired lesson's passes mean, and
   who holds the records of the first lessons.

## What changed since revision 5

A second reader went through the relay line by line on 18 November. It found no way to pass a
lesson without the work or to move money, and two ways the relay could pay gas for a transaction
that was bound to fail: a request that waited in the queue until its deadline was inside the margin,
and a transaction left pending across a restart that was sent again without being checked again.

1. R3 is restated. The margin and the fee headroom are checked on the block the sender builds on,
   not only when the request arrives. A pending transaction is simulated again before it is sent
   again. Each send uses one endpoint, never behind the last block the sender saw mined, and a
   request whose caller has stopped waiting is never sent. The sender's own record is kept per
   relay key, so a new key starts clean.
2. R4 is restated: every free tape-out has a gas ceiling, and the dearest chip of each free lesson
   is measured to fit under it.
3. R7 names what the host's live log view shows.
4. After an independent audit on 18 November: R3 adds the recovery after a chain rollback; R4
   names that only lessons 1 to 3 are free; R10 is new, so a stranger's refused requests cannot use
   up the day of everyone behind one address, and the relay's own failures cost a learner nothing.

## What changed since revision 4

A security self-audit on 16 November ran 128 attacks against the live course contracts and the relay,
on forks of X Layer mainnet: 107 were refused, 15 carried out a limit this document already names and
stayed inside it, and 6 found five gaps. No attack produced a credential without the work or moved
money anywhere but the payout wallet. The attacks are kept as tests in
`packages/contracts/test/attack` and `packages/relay/test/attack`.

1. O3 is new: the deploy key does not stay the operator. Both contracts were offered to the payout
   wallet the same day; until that wallet accepts, the only allowed state is that offer.
2. R3 gains a margin: the relay refuses a design whose deadline is less than 60 seconds ahead of the
   chain's clock. A deadline one second ahead passed simulation and reverted when mined, at the
   relay's cost.
3. R8 is new: the relay holds a switch that refuses every free tape-out before anything else. An
   origin list protects browsers only, and a script can send any origin.
4. R7 is restated: the relay key was on the development machine and is now only in the host's secret
   store, rotated before it was ever named on chain.
5. R9 is new: a limit per client address before any sign-in check, on every route.
6. G17 is restated for the 4-bit register lesson: its dearest chip found so far leaves a margin of
   1.48, not 1.5. The lesson is live and cannot change; the chip still passes on its allowance.
7. Three non-goals are added: a design belongs to its first chip submitted, passed or not; the daily
   cap counts a UTC day; the relay never replaces a transaction stuck below the fee ceiling.

## What changed since revision 3

An independent reviewer read the four contracts and this document on 15 November and found two
important gaps, three small ones and seven places where section C fell short. All were fixed in the
code before deploy, each with a test that fails without the fix.

1. G17 is new, and it is the finding that mattered most. Each lesson's gas allowance must be at
   least one and a half times the cold cost of the dearest chip its limits allow. Measured, it was
   not: a correct computer built to lesson 16's limits, with its memory nested deep through reuse,
   needed 5.36M gas a beat against an allowance of 2.91M, and would have failed for good. TapeOut
   copies memory bits bit by bit at every level of reuse, so the cost follows depth times memory.
   Lessons now limit memory bits (G5), and five lessons' allowances went up.
2. G5 gains a limit on memory bits counted through reuse, set to about twice each reference
   design's memory. It replaces the rule that a lesson without memory takes none, which is now the
   case of a limit of zero.
3. G14: the copy marker is kept per lesson. Shared across lessons, anyone could submit a design
   under another lesson with the same pins and spoil it for every record.
4. G15: a tie in gates goes to the earlier submission, whichever chip was graded first. Before, a
   copier could swap one gate's two inputs, which is a new design to the marker, grade first and
   take the record.
5. S1 and S7: the signed nonce must equal the learner's count of free tries used for that lesson.
   A signature now dies as soon as any later one is accepted; before, a stored signature lived
   until its deadline.
6. S4: the Fab requires its parts balance after a tape-out to equal its balance before. Before, it
   required exactly zero, so one part reaching it any other way would have stopped every chip for
   good.
7. S6 and standard 1: every function the Fab itself defines that changes state now sits behind the
   one reentrancy guard. Adding to the float did not, which made three written claims untrue.
8. R6 is enforced on chain: a lesson that samples its tests cannot be marked free.
9. S7: a Fab cannot be deployed with more than 10 free tries per lesson, or none.
10. O2: the LessonBook cannot be renounced, so the book can never be frozen with a wrong lesson in it.
11. Two non-goals are corrected to match the code: the record rule, and that the copy marker works
    at byte level.

## What changed since revision 2

1. S1 is stricter. The signed design now names the learner, and a signature that was not made by
   that named learner is refused. Before, whoever a signature recovered to became the maker, so a
   signature made for the wrong chain or the wrong Fab would have spent the float on a chip for an
   address nobody holds.
2. G14 is stricter. A design is compared through its reused chips: each reused chip stands in as
   its own design, not its id. Before, two makers who wired the same adder from their own full
   adders had different netlist bytes, and the marker would have missed every lesson that reuses.
3. G15 is stricter. A record moves only to the first chip of a design, so a copy graded before
   the chip it copies cannot take the record from it.
4. S4 is checked by the approval, not the balance: TapeOut's parts contract is approved for the
   exact cost and must take all of it.
5. The open check on X Layer's L1 data fee is closed: the live receipts of 13 November carried none.
6. Two limits found while writing the code are named in the non-goals: a sampled chip nobody
   grades inside the history window costs its maker the try, and a record goes to whoever passes
   a design first.

## What changed since revision 1

1. TapeOut moved new processors to BEM on 8 November: creation costs 0.1 BEM, each parts purchase
   carries a 0.01 BEM fee, part prices are set in BEM. The tape-out fee is still 0.0013 OKB in the
   native coin. Sillu therefore holds two coins where revision 1 assumed one.
2. One contract, the Fab, now carries both ways to a chip (paid and free) and holds the float.
   Revision 1 had a separate Sponsor beside a direct path.
3. Per-learner variants are gone. Every learner gets the same lesson, and the Grader marks the first
   chip of each distinct design, so a copy is shown as a copy.
4. A lesson's tests are data stored on chain with the lesson (a truth table, or recorded runs), not
   a reference chip run beside the learner's. Small lessons are graded inside the tape-out
   transaction; wide ones in later transactions that pick up where the last stopped.
5. Seats (an institution paying for a class) are not in the first version. Their invariants are
   parked, not deleted.
6. A new attack was found and closed (T1): at a part price of zero, one purchase can take a
   processor's whole supply for a single fee.
7. TapeOut's new factory and parts implementations were not source-verified on the explorer on
   12 November. Their behaviour here comes from fork tests, not from reading their code.
8. Measured on X Layer: one block a second; the EIP-2935 history serves 8,191 block hashes; running
   a chip costs about 2,250 gas per gate plus about 30,000 per reused chip inside it.

---

## A) App-class risk profile

In security terms Sillu is five systems that share one identity and one float:
1. An autograder. It runs circuits strangers wrote and issues a public credential on the result.
   The credential is the asset, worth something only if a pass means the chip is correct and the
   wallet named really made it through Sillu.
2. A paymaster. A relay and the Fab spend a shared float on designs users sign.
3. A two-coin ledger. The Fab holds a BEM float, an OKB float and OKB income.
4. A static web app that shows on-chain data, some written by strangers, beside a live wallet
   session, including embedded wallets that can sign.
5. A server that forwards learner input to a paid language model and shows its reply.

The categories that usually hurt systems like these, each tied to a Sillu data flow.

### Autograder
- A1. Calling an address the caller chose. Revision 1 let a submitter name the processor. Closed by
  design: no function takes a processor address, and the Fab only ever tapes out on the Sillu
  processor (G2).
- A2. Checking before the thing exists. Revision 1 let a submitter name a circuit id. Closed by
  design: the Fab tapes the chip out and submits it in one transaction (G1).
- A3. Weak or expiring randomness. Applies to the lessons too wide to test on every input. The
  seed is the hash of a block after the submission. BLOCKHASH and the EIP-2935 history both run
  out, the sequencer orders blocks, and a learner can watch a grading call in simulation. What
  limits it: a zero hash never yields tests (G3), every attempt is a new paid chip (G11), and
  anyone may send the grading call, so a learner cannot hold back a failing one.
- A4. Gas griefing and unbounded work. Anyone can call grade with any gas limit. If a failing run
  were recorded as a fail, a caller could starve a correct chip of gas and write "failed" on it.
  Gate count alone understates cost: each reused chip adds a call (G4, G5).
- A5. Parser mismatch. The same netlist is read by TapeOut, by the Fab (to count parts), by the
  Grader (to check lineage), by the browser simulator and by the tutor. A reader that gets one
  record length wrong loses its place and can miss a reuse that TapeOut still runs.
- A6. Identity confusion. The maker is the caller on the paid path and the signer on the free
  path, while TapeOut only knows the Fab as the address that taped out. If lineage, passes and the
  credential read different identities, a chip can earn credit for the wrong wallet (G8, G9).
- A7. Public answers. Every netlist can be read on chain, so a passing design can be copied. This
  applies and cannot be closed. It is a named non-goal, with the copy marker as the honest answer
  (G14).
- A8. Removed with per-learner variants (it concerned their masks).
- A23. Wrong test data. A lesson's stored expected outputs are the lesson. If they are wrong,
  correct chips fail or wrong chips pass, and a lesson cannot be edited (L1).

### Paymaster
- A9. Sybil drain. Free tries are per wallet and wallets cost nothing. If the Fab took free
  tape-outs from anyone, every off-chain limit would be skipped.
- A10. Spending before checking. The Fab buys parts before the tape-out. A signed netlist far
  larger than the lesson allows would buy parts for a chip that can never pass.
- A11. Signature replay and scope: a wrong domain, a reused nonce, a malleable signature, or a
  signed message that does not pin the netlist.
- A12. Hot wallet drain. A relay that broadcasts without simulating pays gas for every revert.
- A13. Spoofed rate-limit keys: an IP read from a client header, IPv6 users rotating inside a /64,
  an identity read from the request body instead of a verified token and the signature.
- A14. Reentrancy. Buying parts calls the Fab's ERC-1155 hook in the middle of the flow. Revision
  1 also worried about learner code running during the chip's transfer and the credential's mint;
  the design now moves the chip with a plain transfer and mints the credential without a hook, so
  no learner code runs at all (S6).

### Ledger
- A15. Mixed accounting. Three ledgers in two coins sit in one contract. Plain OKB sent with no
  ledger, a price that changes between quote and send, and income spent as float are the risks.
- A24. Fees that move under us. The Fab pays whatever the parts contract asks. TapeOut's own code
  fixes our processor's fees at creation, but that code is unpublished, so a ceiling stands
  between a surprise and the float (M6).

### Web app
- A16. Stored script injection from chain data. Processor names and stories are free text anyone
  can set. Lesson text, token metadata and the address in the verify page's URL are inputs too.
  Script on our origin can drive the embedded wallet.
- A17. Wallet origin binding. The embedded-wallet app id is public and its allowed origins decide
  who can use it. Anyone can publish a site on a sibling tapekit.org subdomain.
- A18. Code delivery. Our script reaches learners through the TapeKit gateway, the DeWEB container
  (writable by whoever holds its owning circuit and by any operator whose time is not up), a web
  host, and npm packages at build time.
- A19. Clickjacking. DeWEB serves static files, frame rules may not be settable, and embedded
  wallet prompts render inside the page.
- A20. Lying reads. The verify page shows whatever one public RPC returns.

### Tutor
- A21. Open proxy. A hint endpoint that forwards client strings is a free model endpoint.
- A22. Prompt injection and unsafe output. Netlist text is written by the learner and the reply
  is shown in our page.

### Categories that do not apply
- SQL or shell injection: no database and no shell. The only store is a rate-limit cache reached
  through its client with keys the server builds.
- Classic SSRF: no server fetches a URL a user supplied.
- Path traversal and uploads: no server filesystem, and only the operator writes DeWEB paths.
- CSRF: applies only if the API trusts cookies. An access token in a header is not sent cross-site.
- Front-running for profit: there is no market, and every field that matters in a free tape-out
  is signed, so a copied call has the same result for the same learner.

---

## B) Threat model

### Trust boundaries
1. Browser to the relay's endpoints. Untrusted JSON and headers reach a server holding the relay
   key, the model key and the cache token.
2. Relay to the model provider and back.
3. Any account to the Fab's paid tape-out and to the Grader's grade call.
4. Learner signature to the Fab. A signed message becomes permission to spend the float.
5. Relay key to the Fab. A hot key on a serverless host.
6. Fab to Grader. The Fab vouches for who made a chip.
7. Grader to TapeOut. The Grader runs chips strangers designed and reads back their size.
8. Fab to TapeOut's parts and circuits contracts, and the treasury to TapeOut's factory. Third
   party code; the factory can be upgraded by a 3-of-5 multisig and two implementations are
   unpublished.
9. Grader to Credential: the power to issue.
10. Chain to browser through public RPC.
11. Embedded-wallet provider to browser and server: identity claims and signing.
12. Gateway, DeWEB container, web host and npm to the learner's browser: code delivery.
13. Parked with seats.
14. Operator key to the LessonBook and the Fab's settings.
15. X Layer's sequencer to the Grader: block hashes used as seeds.

### Attacker-controlled inputs
Direct, on chain:
- Paid tape-out: lesson id, netlist bytes, pin counts, the value sent, the caller.
- Free tape-out: signature, netlist bytes, every field of the signed design, and the signing key.
- grade: the submission id, the caller, the gas limit, the timing, including waiting until the
  seed block has aged out.
- Transfers of chips, and unsolicited OKB, tokens and NFTs sent to our contracts.

Indirect, on chain:
- What a submitted chip returns when run, and its reported size.
- The chips a netlist reuses.
- Block hashes, chosen by the sequencer.
- A learner's set of passed chips, built from their own earlier work.
- Answers from TapeOut's contracts, should those change.

Off chain:
- Every field and header of a relay request; identity tokens (genuine, but one person can hold
  many accounts); RPC responses; the model's text; the verify page's URL; netlists pasted into the
  editor; wallet metadata; npm packages.

### Privileged position and assets
- The relay's hot wallet: OKB for gas, and the right to start free tape-outs.
- The Fab's floats and income.
- Part income owed to the treasury.
- Credential issuance, and the Fab's record of who made each chip.
- Server secrets: relay key, model key, cache token.
- The circuit that owns the DeWEB container, and any container operator key.
- The embedded-wallet app: sign-in and wallets for every learner who uses it.
- Server logs that put an IP, an identity and a wallet side by side.
- The operator key: add and retire lessons, set prices and limits, withdraw.

### Attacker goals
1. A credential without the work: a chip named as someone else's, a copied design passed off as
   original, a wrong chip that slips through sampled tests, a lineage reader that misses a reuse.
2. Drain the float: many wallets on the free path, oversized netlists, replayed signatures, a fee
   that jumps.
3. Burn our running costs: requests that make the relay broadcast reverts, the hint endpoint used
   as a free model.
4. Take over learners' wallets or the site: chain text rendered as HTML, a sibling site using our
   wallet app, a stolen container key, a poisoned package, a framed signing screen.
5. Break other learners' progress: starve a grading call of gas so a correct chip is failed, buy
   out the processor's part supply, let a seed age out.

---

## C) Defensive-programming standards (the definition of done)

### Grader
- G1. A chip's bytes are fixed on chain before any test input for it can be known: the Fab tapes
  it out and submits it in the same transaction, and for sampled lessons the seed block comes
  strictly after that transaction's block.
- G2. Only chips taped out through the Fab, on the Sillu processor, are ever graded. submit takes
  calls from the Fab alone, and no function anywhere takes a processor address. Test: submit from
  any other caller reverts.
- G3. Sampled tests come only from the real hash of a block after the submission. A zero or
  unavailable hash never yields tests. A submission whose seed block has aged out of the 8,191
  block history expires as not passed and is never re-armed.
- G4. The result of grading depends only on the chip, the lesson and the seed, never on who calls
  or how much gas they send. Each run of a chip gets a fixed gas allowance set by its lesson.
  grade stops, without recording anything, when it cannot give that allowance in full, and a chip
  that runs out inside its allowance fails. Test: grade a correct chip while lowering the gas
  limit step by step; every call passes, makes partial progress or reverts, and none records a
  fail. G4 rests on G17.
- G5. Everything grading does is bounded before the chip first runs: its pin counts equal the
  lesson's; its gates, its memory bits (both counted through reuse), its netlist length and its
  reused chips at every level are within the lesson's limits, and a lesson without memory allows
  none; the number of tests and beats is fixed by the lesson. The count of reused chips comes from
  walking the netlist and adding the stored counts of the chips it reuses, since gate count alone
  understates cost. Memory has its own limit because every level of reuse copies the memory below
  it on each beat.
- G6. A pass means that for every test the lesson prescribes and every beat, the chip's outputs
  equal the lesson's stored expected outputs over exactly its output pins. A lesson that tests
  fewer than all its rows publishes how many it runs and the chance that a chip wrong on a given
  share of inputs still passes. For the lessons with memory: a chip right on the always-checked
  runs and on k of the n drawn runs passes with chance (k / n)^2, where n is 31, and 30 for the
  counter.
- G7. Removed. It bounded per-learner masks, which no longer exist.
- G8. Each chip has one maker: the caller on the paid path, the signer on the free path, written
  by the Fab in the tape-out transaction and never changed. Lineage, pass records, events and the
  credential all read that one value. Nobody else, the relay included, can name a maker. Test: the
  relay cannot attribute a chip to an address that did not sign for it.
- G9. A chip earns credit for its maker only, however often the chip itself changes hands later.
- G10. Lineage: every reuse in a submitted netlist names the Sillu processor and a chip that has
  already passed for the same maker. A netlist the reader cannot follow exactly to its last byte
  is refused.
- G11. Tries are finite and each one costs something: every try is a new chip, taped out and paid
  for or drawn from a capped free allowance; a chip is graded at most once; a failed or expired
  chip is never graded again.
- G12. A chip is accepted for a lesson only if its maker has passed every lesson that one
  requires.
- G13. A lesson never changes after it is added: pins, limits, tests, expected outputs and
  required lessons are fixed. Retiring a lesson stops new chips for it and changes nothing else.
  Nothing in a lesson is an address the Grader calls; test data is read, never executed.
- G14. The copy marker is truthful. The first chip submitted for a lesson with a given design is
  recorded once as that lesson's first of the design, and every later identical chip for the same
  lesson points to it. A design is the pin counts and the records, with each reused chip standing
  in as its own design, not its id, so the same wiring built from two makers' own parts is one
  design. The comparison is of bytes: a gate with its two inputs swapped is a new design.
- G15. A lesson's record moves only to a chip that passed that lesson, is the lesson's first of its
  design, and has fewer gates than the holder, or as many and an earlier submission (a lower chip
  id). The holder therefore never depends on the order chips happen to be graded in, and a copy
  never holds a record.
- G16. Grading in pieces gives the same result as grading in one call. Progress only moves
  forward, the order of tests is fixed by the seed, and anyone may send the next piece.
- G17. Every live lesson's gas allowance per beat is at least one and a half times the cost of the
  dearest chip the lesson's limits allow, run cold (every account it touches unread before), so
  that the allowance never decides the result for a correct chip. Shown by one measured test per
  lesson over several shapes: long chains of gates, the deepest nesting, the widest reuse, reused
  chips with the widest pins in the course, and all memory at the bottom of the deepest nesting.

### LessonBook
- L1. A lesson goes live only with a reference chip that passes it under the real Grader, and the
  check that this happened is a public test anyone can rerun. The contract itself cannot know a
  truth table is the intended one; this is the operator's duty, stated in O2. For a lesson added
  after the course was seeded, the reference chip passes on a fork of the live course in that public
  test, and the first chip to pass on chain is a learner's.
- L2. A lesson with memory cannot be passed by a chip that ignores its inputs, nor by one that
  breaks a behaviour the lesson names. It stores at least 32 runs from a cleared chip whose
  expected answers all differ. Its hand-made runs are always checked, and at least two more are
  picked by the hash of a block after the chip is made. Before it goes live its stored runs are
  run against a list of deliberately wrong chips, each with one named behaviour broken, and every
  one must fail an always-checked run. The list is finite and is in a public test.

### Credential
- CR1. Only the Grader issues, and its address is fixed at deploy. At most one credential per
  learner per lesson. Issuing runs no learner code. No path can move a credential.
- CR2. Token metadata is valid for every token that can exist and holds only numbers, hex
  addresses and operator text checked against a fixed character set when its lesson was added.
- CR3. A pass record holds what a stranger needs to rerun it: lesson, chip, seed block, number of
  tests, and the earlier chip of the same design if there is one.

### Fab, free path
- S1. The float pays only for a design the learner signed. The signature covers the learner's
  own address, the lesson, the hash of the netlist, the pin counts, a nonce and a deadline, under
  an EIP-712 domain that names chain 196 and the Fab's address. A signature not made by the
  learner it names is refused. The nonce must equal the learner's count of free tries used for that
  lesson, so each signature spends once and dies as soon as any later one is accepted; it also fails
  after its deadline. Malleable signatures are refused. The bytes taped out are the bytes hashed.
- S2. A free tape-out happens only when the relay is the caller and only for a lesson marked
  free, so the off-chain identity checks cannot be skipped. Free chips per day have a cap on
  chain, so a stolen relay key or a swarm of wallets loses at most one day's cap.
- S3. The Fab never pays for a chip that cannot be accepted. Before it buys anything: the lesson
  exists and is not retired, the pin counts match, the netlist is within the lesson's length
  limit, and the parts it will burn are within the lesson's limit.
- S4. Parts bought equal parts burned. The Fab buys exactly the NAND and LATCH counts the tape-out
  burns, approves the processor for the exact cost read from it in the same call, requires that
  all of that approval was taken, and holds exactly as many parts afterwards as before. A count or
  a cost that disagrees with TapeOut's own makes the call revert. A part that reaches the Fab some
  other way stops nothing.
- S5. The chip recorded is the one the tape-out returned in the same call, and it is in its
  maker's wallet when the transaction ends. Otherwise nothing happens.
- S6. Nothing that runs during a parts purchase can change nonces, allowances or ledgers, or read
  stale values of them. The Fab accepts parts only from the Sillu parts contract, in a purchase it
  started itself. No learner code runs anywhere in a tape-out.
- S7. Each learner gets a fixed number of free tries per free lesson, from 1 to 10, set at
  deploy. No allowance is unlimited.

### Fab, paid path
- P1. A paid tape-out takes exactly the lesson's current price in OKB. Any other amount reverts,
  so a price change between quote and send costs the learner nothing.
- P2. Of each price paid, exactly TapeOut's tape-out fee leaves for TapeOut and the rest is
  credited to income. A chip's BEM cost is always paid from the BEM float.
- P3. If a float cannot cover a chip, the tape-out reverts before anything is spent or charged.

### Money
- M1. The Fab keeps three ledgers that never mix: OKB income, OKB float, and BEM float, which is
  its whole BEM balance. OKB income plus OKB float never exceeds the OKB it holds. Plain OKB
  transfers are refused; OKB that arrives without a call can only be moved into the float.
- M2. The operator can withdraw income and float to the one payout address fixed at deploy, and
  nowhere else. No setting lets the operator touch a maker, a result or a lesson.
- M3. Parked with seats (the price a seat buyer agreed to).
- M4. Parked with seats (a seat is spent only with the institution's authority).
- M5. The key for the address that receives the processor's part income is on no server. Upheld
  by SilluTreasury: the creator is a contract with no owner that can pay only one address.
- M6. The Fab pays TapeOut's fees as read from the processor at the moment of the call, and
  refuses a chip whose BEM cost is above a ceiling the operator set.
- T1. Nobody can make the Sillu processor unable to mint parts for less BEM than exists. Upheld
  by a part price of at least one base unit against a supply of 10^24. The attack on a zero-price
  processor is carried out in the tests, as is the check that ours cannot be bought out.

### Relay and API
- R1. The relay takes the learner to be the address recovered from the signature, under the
  domain read from the Fab, never a field of the request. Rate limits key on that address, on the
  identity from a verified access token, and on the client address the platform sets, with IPv6
  grouped by /64.
- R2. An identity can ask for a free tape-out only for a wallet linked to it.
- R3. The relay never broadcasts a transaction that fails simulation at the latest block, nor one
  whose signed deadline is less than 60 seconds ahead of the chain's clock, so that it cannot pass
  simulation and expire before it is mined. Both checks run on the block the sender builds that
  transaction on, after any wait in its queue, and on the one endpoint it uses for that whole send,
  which is never behind the last block it saw one of its own transactions mined in. A transaction
  left pending is simulated again before it is sent again; one that would now revert and that the
  node no longer holds is forgotten and its nonce reused. The sender signs nothing when the fee
  ceiling is below 1.25 times the base fee, and sends nothing after the caller has stopped waiting.
  Its record of pending work and next nonce belongs to one relay key. When the chain's nonce is
  below that record with nothing pending, the sender waits 10 blocks past the last one it saw mined,
  then takes the chain as right: a transaction it saw mined was rolled back, and waiting longer
  would refuse every learner for good.
- R4. A stolen relay key can spend its own gas and at most one day's free cap. It cannot name a
  maker, pass a chip, move a ledger or change a setting. Its balance is kept to a few days of gas.
  The relay's own sender gives no transaction more than 8 million gas. Only lessons 1 to 3 are free,
  and the dearest chip of each is estimated below that ceiling with a fifth to spare. The Fab would
  accept any lesson graded in its tape-out as free, so another lesson is marked free only after its
  dearest chip is measured the same way; the larger ones need about twice the ceiling.
- R5. When the cache, identity verification or the RPC is unavailable, the API refuses. Every
  request has a size cap, a schema with integer types and ranges, and a timeout.
- R6. The relay never needs to call grade: only a lesson graded inside its tape-out can be marked
  free, which the Fab enforces. Grading a paid lesson is sent from the learner's own wallet, or by
  anyone.
- R7. The relay key exists only in the host's secret store: it was made there and never written to
  a file. Local development and tests use a key made fresh for each run. No secret reaches a public
  variable, the client bundle, a log line or an error sent to a client. Error text from providers
  and the RPC is never passed through. The host stores only the relay's own log lines, for 7 days;
  its invocation logs and traces are off and query strings are dropped. Its live view, which stores
  nothing and cannot be switched off, shows each request with its headers, including a learner's
  short-lived sign-in token, to whoever on the host account is watching. That account is the
  operator's alone.
- R8. The relay refuses every free tape-out while its switch is off, before reading the request or
  asking anything outside. The switch is off until launch.
- R9. Every route has a limit per client address that runs before any sign-in check, so requests
  that never sign in still cost a bounded amount.
- R10. A learner's quota pays only for requests the relay could have sent. The per-address day is
  counted only once the chain check has passed, so a stranger's refused requests never use it up for
  everyone behind the same address. When the relay itself fails with nothing broadcast, every hit
  that request spent is given back; a refusal for the learner's own design, tries or deadline is
  not.

### Tutor
- H1. The model sees only a prompt the server built from parsed values: lesson text from our own
  list, the netlist rewritten from parsed records within the lesson's size limit, and inputs and
  outputs as bit strings the server computed. No free text from the client reaches it.
- H2. Spend is bounded: limits per identity and per day, a fixed cap on output, a timeout and a
  monthly cap with the provider. On any error the learner gets no hint.
- H3. The hint reaches the page as plain text with a length cap: no HTML, links or images.

### Web app
- W1. No string from the chain, a URL, a wallet, an RPC, a file or the model is ever treated as
  HTML, as script or as a link to follow. Addresses are parsed by a library and shown checksummed.
- W2. The embedded-wallet and wallet-connection services accept only Sillu's exact origins. Never
  a wildcard over a shared parent domain.
- W3. Every signature and transaction request shows the learner what it does before signing.
  Signing without a confirmation screen is off.
- W4. Signing screens refuse to work inside a frame on another origin.
- W5. The circuit that owns the DeWEB container is held by a key that is on no server and is not
  the relay's. Any container operator expires when the upload ends.
- W6. Scripts load only from our own origin. The page connects only to our API, the listed RPC
  endpoints and the wallet services.
- W7. The verify page says only what the chain proves: this wallet taped out this chip through
  Sillu, the chip passed this lesson on these tests, and whether an earlier chip has the same
  design. It never says "designed by". It reads from two independent RPC endpoints and shows a
  disagreement as an error.
- W8. Circuit ids taken from receipts come only from logs emitted by the Sillu processor and Fab.
- W9. Any "not us" number a page shows (learners, chips, makers) leaves out every wallet on the
  team's own list, and that list is published.

### Operator
- O1. How the contracts point at each other is fixed at deploy. No key can redirect issuance,
  attribution or a ledger.
- O3. The deploy key does not stay the operator. Both contracts are handed to the payout wallet in
  two steps; until it accepts, the deploy key's only allowed state is that offer.
- O2. The docs list every operator power and what it can break: handing the role to another wallet,
  setting the BEM ceiling, adding a lesson with wrong tests,
  retiring a lesson others build on, prices, the free list, the daily cap, the relay, pausing, and
  withdrawing the floats. Neither the LessonBook nor the Fab can be renounced: with no operator a
  wrong lesson could never be retired and the floats could never be withdrawn.
- O4. The LessonBook and the Fab are handed to a contract only when its verified source shows that
  it can make one set of changes fixed by hash at its deploy, once, that it reads every change
  back, and that it ends the same transaction by offering both to the operator wallet it was built
  with and to no one else. Until the operator accepts, that contract owns both and can do nothing
  with them.

### General standards

1. Primitives over lists. Each check says what it covers and what it does not.
   - Signatures: OpenZeppelin's EIP712 and ECDSA on chain, a standard typed-data recovery off
     chain. Covers malleability and the zero address. Does not cover contract wallets.
   - Non-transferable credential: one override of the token's update step that reverts unless it
     is a mint. Covers every transfer entry point, including any a library update adds.
   - Token moves: SafeERC20, exact allowances, reset to zero. One reentrancy guard across every
     state-changing function the Fab and the Grader define. The one exception is the two-step
     ownership hand-over inherited from OpenZeppelin, which touches no ledger, chip or result.
   - Small lessons: test every input, never a hand-picked list.
   - Lessons with memory: many stored runs with different answers, some picked by a block hash,
     and a list of wrong chips the runs must refuse (L2). One stored run is a hand-picked list.
   - Text in pages: text nodes only, a rule a grep can check.
   - Rate limits: an atomic sliding window. Covers concurrent requests, not large address pools.
2. Normalize before you compare.
   - One maker identity everywhere (G8, R1).
   - One netlist byte array from the request, to the hash, to the tape-out. The contract hashes
     its own calldata.
   - One netlist reader, with TapeOut's record lengths (NAND 7 bytes, LATCH 4, REF 31 plus 3 per
     input), shared by the Fab and the Grader. A cross-check test runs real mainnet netlists
     through it and requires the same counts TapeOut reports.
   - Two different gate numbers with different names in code: parts burned (the chip's own
     records) and gates (counted through reuse).
   - Outputs are compared over exactly the lesson's output pins, with unused high bits ignored on
     both sides by the same function.
   - Circuit ids are 64-bit inside a reuse record and 256-bit elsewhere, widened before comparing.
3. Validate outputs like inputs.
   - Token metadata is read by wallets and explorers (CR2). Events are read by pages and
     indexers and always name the real maker. Pass records are read by strangers (CR3, W7). The
     hint is read by a browser (H3). API responses carry a transaction hash or a fixed error code.
   - Logs never hold access tokens or keys. Addresses and IPs are kept for a stated number of days.
4. Fail closed.
   - Refuse on: a zero block hash, an unreadable netlist, a pin mismatch, an unknown or retired
     lesson, a stale nonce, a passed deadline, a float that cannot cover the chip, a fee above the
     ceiling, a parts count that disagrees with TapeOut's, more memory than the lesson allows.
   - Limits apply to netlist bytes, reused chips, memory bits, tests, beats, request size and
     model output, and every outside call has a timeout.
   - Safe defaults at launch: a small daily free cap, a small hot-wallet balance, confirmation
     screens on, plain transfers refused.
5. Non-goals: what Sillu does not defend against.
   - Authorship. Sillu proves a wallet taped out a chip that passed. It does not prove who drew
     it. Netlists are public and can be copied; the copy marker shows a copy for what it is and
     does not stop one. The marker compares bytes: a design changed by one gate, or with one
     gate's inputs swapped, is a new design to it, and the same design in another lesson is that
     lesson's own first.
   - Full correctness on wide lessons. Sampled tests prove the published number of tests and
     nothing more.
   - A wrong chip nobody listed. L2's list of wrong chips is finite. A chip with memory that is
     right on the always-checked runs and on most of the drawn ones passes at the chance G6 states.
   - What a pass of a retired lesson means. Results and credentials are never revoked, so a pass of
     a lesson stands after the lesson is retired, with the tests that lesson had. Lessons 12 to 16
     as first added were retired on 23 November; the only chips that ever passed them are the
     team's reference chips 15 to 19.
   - The records of the first 16 lessons. The team's reference chips were the first chip of their
     design in each, and hold each record. A learner who draws the same design is marked as
     matching it and cannot hold that record. Lessons 17 to 21 have no chip from the team.
   - A sampled chip nobody grades in time. Its tests come from the hash of the block after the
     tape-out, which X Layer serves for 8,191 blocks, a little over two hours. If no one calls
     grade inside that window the chip expires as not passed and the try is spent. Anyone can
     make the call, and the app makes it as soon as the block exists.
   - Who owns a design. The first chip submitted with a design owns it in its lesson, passed or not.
     If that chip is never graded and expires, a later correct chip of the same design is marked as
     its copy and cannot hold the record. The app grades a learner's own sampled chip at once, so an
     honest chip does not expire; a stranger can still keep one design off the record board for the
     price of a chip. It never touches a pass or a credential.
   - What one day means. The daily free cap counts a UTC day, so close to midnight two days' caps can
     be spent in minutes.
   - A transaction stuck below the fee ceiling. The relay sends one transaction at a time and never
     replaces one; if fees rise past its ceiling, free tape-outs wait until it is mined.
   - Who holds a record first. A record goes to the smallest chip, and between equals to the one
     submitted first, among chips that are their lesson's first of their design. Someone who sees
     a smaller design and submits it first is, on chain, its first maker. That matters only if a
     prize ever rides on records, and it is said here so that nobody assumes otherwise.
   - A lesson near the gas bound if X Layer adds a per-transaction cap. A lesson graded inside its
     tape-out may have its allowances add up to 15M, and a whole tape-out at full allowance can run
     about 2.5M above that. X Layer enforced no per-transaction cap when measured on 12 November.
     Should it adopt EIP-7825's 16.7M, such a lesson would be retired and added again with shorter
     runs. A tape-out that runs out of gas reverts and spends nothing.
   - Trusted parties: X Layer's sequencer; TapeOut's multisig, its frozen processor code and its
     two unpublished implementations; the BEM token's owner; the embedded-wallet provider; the
     gateway that serves our code; the web host, the cache and the model provider; public RPC
     for reads (W7 narrows this).
   - Sybil resistance beyond a verified sign-in plus caps. Abuse is limited, not prevented.
   - Privacy. Progress, chips and payments on chain are public. Server logs link an IP and a
     wallet for as long as they are kept.
   - A float that runs dry or loses value: lessons stop until it is topped up, and nothing is
     lost. Watching it is an operating duty, not something the contracts do.
   - Credential revocation, refunds, and seats.
   - The operator acting within the powers O2 lists.
   - A learner's own wallet being compromised, or phishing on other origins.
   - Relay censorship. The relay may refuse a request; the paid path stays open to anyone.

---

## D) Where each contract invariant is upheld

Code paths are under `packages/contracts/src`. Tests are under `packages/contracts/test` and run
against a fork of X Layer mainnet with `forge test --fork-url https://xlayerrpc.okx.com`. The
tutor and web invariants (H, W) have no code yet and are not in this table. The relay's tests run
with `npm test` in `packages/relay`, and its end-to-end test against a fork with `bash scripts/fork-e2e.sh`. O2 is a
duty of the docs page, not of a contract.

| Id | Upheld in | Shown by |
|---|---|---|
| G1 | `Fab._make` tapes out and submits in one call; `Grader.submit` sets the seed block to the next block | `Grader.fork.t.sol`: `test_Submit_GradesInlineOrWaitsForALaterBlock`, `test_Grade_WaitsUntilTheSeedBlockHasPassed` |
| G2 | `Grader.submit` takes the Fab alone and reads the maker back from it; the Fab holds one fixed processor | `testFuzz_Submit_OnlyTheFab`, `test_Submit_RefusesAChipTheFabDidNotMake` |
| G3 | `Grader.grade` | `test_Grade_RunsTheChosenCasesThenTheRunsTheSeedPicks`, `test_Grade_ReadsAnOlderSeedFromTheBlockHashHistory`, `test_Grade_AZeroHashInsideTheWindowGradesNothing`, `test_Grade_ExpiresOnceTheSeedBlockHasAgedOut` |
| G4 | `Grader._grade`, `_beatGas`, `_beat` | `test_Gas_StarvingACorrectChipNeverRecordsAFail`, `test_Gas_StarvingATapeOutNeverLeavesAFailedChip`, `test_Gas_EveryRunGetsExactlyTheLessonsAllowance`, `test_Gas_AChipThatOutrunsItsAllowanceFails`; with each call its own transaction (`forge test --isolate`), all of `test_Gas_` and `test_Pieces_` |
| G5 | `Grader._checkSize`, `_lineage`, `submit`; `LessonBook._checkShape` | `test_Submit_RefusesPinsThatAreNotTheLessons`, `test_Submit_RefusesMemoryInALessonWithoutIt`, `test_Submit_TakesMemoryUpToTheLessonsLimit`; `LessonBook.t.sol`: `test_AddLesson_MemoryLimitFitsTheLesson`; `test_Submit_CountsGatesThroughReuse`, `test_Submit_RefusesMoreReusedChipsThanTheLessonAllows`, `test_Submit_CountsReusedChipsAtEveryLevel`, `test_Submit_RefusesANetlistLongerThanTheLessonAllows` |
| G6 | `Grader._beat`, `_sameBits` | `test_Pass_OnlyTheRightFunctionOfSixteen`, `test_Pass_ComparesEveryOutputPinAcrossBytes`, `test_Pass_IgnoresBitsAboveTheLastOutputPin`, `test_Pass_StepsAChipWithMemoryThroughItsRun`, `test_Fail_AnAnswerShorterThanTheOutputPins`, `test_Grade_ASubtlyWrongChipLivesOrDiesByTheSeed`. The odds are published in ARCHITECTURE.md section 9. |
| G8 | `Fab._make` writes the maker once; `Fab.tapeOutSponsored` takes the signer; `Grader.submit` reads `chipOf` | `Fab.fork.t.sol`: `test_Sponsored_TheRelayCannotNameAMaker`, `test_TapeOut_MakesHandsOverAndGradesInOneTransaction` |
| G9 | `Grader._lineage` and `_pass` use the recorded maker, never the chip's current owner | `test_Credit_StaysWithTheMakerWhenTheChipIsSold` |
| G10 | `Grader._lineage`, `NetlistReader` | `test_Lineage_RefusesAChipFromAnotherProcessor`, `test_Lineage_RefusesChipsThatHaveNotPassedForThisMaker`, `test_Lineage_RefusesAChipStillWaitingForItsGrade`; `NetlistReader.fork.t.sol` |
| G11 | `Grader.submit`, `grade`; `Fab.tapeOut`, `tapeOutSponsored` | `test_Submit_OncePerChip`, `test_Grade_NothingToGradeForUnknownOrFinalChips`; `Fab.fork.t.sol`: `test_TapeOut_AWrongChipIsMadePaidForAndFailed` |
| G12 | `Grader._checkRequired` | `test_Required_OnlyTheMakersOwnPassesCount` |
| G13 | `LessonBook` has no function that edits a lesson; `Fab._make` refuses a retired one | `LessonBook.t.sol`: `test_Retire_ChangesOnlyTheRetiredFlag`; `test_Retire_DoesNotStopAChipAlreadySubmitted` |
| G14 | `Grader.submit`, `_lineage` | `test_Copy_ALaterIdenticalChipPointsToTheFirst`, `test_Copy_ADifferentDesignIsNotMarked`, `test_Copy_IsMarkedWithinALessonOnlyAndAfterAFail`, `test_Copy_SeesThroughReusedChips` |
| G15 | `Grader._pass` | `test_Record_MovesOnlyToAStrictlySmallerPassingChip`, `test_Record_ATieGoesToTheEarlierSubmission`, `test_Record_NeverGoesToACopy` |
| G17 | `Course._allowance` (the lesson data); checked against the TapeOut processor itself | `Allowance.fork.t.sol`: `test_Allowance_IsAtLeastOneAndAHalfTimesTheDearestColdBeat`; `RevisedAllowance.fork.t.sol`: `test_RevisedAllowance_IsAtLeastOneAndAHalfTimesTheDearestColdBeat` (lessons 17 to 21); `Course.fork.t.sol`: the four `test_Allowance_` tests |
| G16 | `Grader._grade`, `_pause`, `_runFor` | `test_Pieces_GiveTheSameResultAsOneCall`, `test_Pieces_CarryAChipsMemoryAcrossCalls`, `test_Grade_TakingTheSeedIsProgressAndOutlivesTheWindow` |
| L1 | The operator's duty; the lessons and their reference chips are in `script/course` | `Course.fork.t.sol`: `test_L1_EveryReferenceChipPassesItsOwnLesson`; `CourseRevisionRehearsal.fork.t.sol`: `test_AfterTheRevision_ALearnerPassesTheNewLessonsInOrder`, `test_L1_ReferenceChipsAnswerEveryStoredRun` |
| L2 | The lesson data: `Course._revisedStateful`, `beatInputs`, `_counterResetRun`, `_seenBefore`; picked by `Grader._runFor` | `WrongChips.fork.t.sol`: `test_WrongChips_EveryOneFailsAnAlwaysCheckedRun`; `audit/ReplayChip.audit.t.sol` (the replay chip under 64 block hashes; no two stored runs expect one answer); `CourseRevisionRehearsal.fork.t.sol`: `test_Counter_StoredRunsWrapAndResetFromHighCounts`, `test_Counter_AResetThatMissesTheTopBitNeverPasses` |
| CR1 | `Credential.issue`, `_update`, `approve`, `setApprovalForAll` | `Credential.t.sol`: `testFuzz_Issue_OnlyTheGrader`, `test_Issue_OncePerLearnerPerLesson`, `test_Issue_CallsNothingOnTheHolder`, `test_Token_CannotBeMovedApprovedOrBurned` |
| CR2 | `Credential.tokenURI`; `LessonBook._checkName` | `testFuzz_TokenURI_ParsesForAnyChipId`; `LessonBook.t.sol`: `testFuzz_AddLesson_NameHoldsOnlySafeCharacters` |
| CR3 | `Grader.passesOf` | `test_PassesOf_HoldsWhatAStrangerNeedsToCheckAgain` |
| S1 | `Fab.tapeOutSponsored`, `designDigest` | `test_Sponsored_ASignatureSpendsOnce`, `test_Sponsored_FailsAfterTheDeadline`, `test_Sponsored_TheNetlistMustBeTheOneSigned`, `test_Sponsored_ChangingAnySignedFieldBreaksTheSignature`, `test_Sponsored_TheSignatureIsBoundToThisChainAndThisFab`, `test_Sponsored_RefusesMalleableAndShortSignatures`, `test_Sponsored_TwoSignaturesForOneTryOnlyOneSpends`, `test_Sponsored_TheTryCountAndTheNonceStayInStep` |
| S2 | `Fab.tapeOutSponsored`, `_countFreeChip` | `testFuzz_Sponsored_OnlyTheRelay`, `test_Sponsored_OnlyLessonsMarkedFree`, `test_Sponsored_TheDailyCapHoldsAcrossAllLearners` |
| S3 | `Fab._make` | `test_TapeOut_RefusesBeforeBuyingAnything` |
| S4 | `Fab._buyParts`, `_make` | `test_TapeOut_BuysExactlyThePartsOfEachKindTheChipBurns`, `test_TapeOut_AChipOfOnlyMemoryPartsBuysOnlyThose`, `test_TapeOut_AChipOfReusedChipsBuysNothing`, `test_TapeOut_RevertsWhenTheProcessorTakesADifferentSumThanItReports`, `test_TapeOut_RevertsIfAPartBoughtIsNotBurned`, `test_TapeOut_AStrayPartInTheFabDoesNotBlockTapeOuts`; `FabLedgers.fork.t.sol`: `invariant_NoPartsAndNoAllowanceLeftBehind` |
| S5 | `Fab._make` | `test_TapeOut_MakesHandsOverAndGradesInOneTransaction`, `test_TapeOut_RevertsIfTheReturnedChipIsNotTheFabs`, `test_TapeOut_RevertsIfTheChipDoesNotReachItsMaker` |
| S6 | `Fab.onERC1155Received`; one reentrancy guard over every state-changing function the Fab defines; a plain transfer and a plain mint | `test_Hook_RefusesPartsFromAStranger`, `test_Hook_RefusesEveryCallOutsideAPurchase`, `test_TapeOut_CallsNothingOnAContractMaker`, `test_Rescue_ATokenThatCallsBackIntoTheFabIsRefused` |
| S7 | `Fab.tapeOutSponsored`; the Fab constructor bounds the tries to 1 to 10 | `test_Sponsored_EachLearnerGetsAFixedNumberOfTriesPerLesson`, `test_Sponsored_NoFreeTriesForALessonAlreadyPassed`, `test_Constructor_FreeTriesRunFromOneToTheCap` |
| R6 | `Fab.setFree` refuses a lesson that samples its tests | `test_SetFree_RefusesALessonThatSamplesItsRuns` |
| P1 | `Fab.tapeOut` | `testFuzz_TapeOut_TakesExactlyThePrice`, `test_TapeOut_APriceChangeBetweenQuoteAndSendCostsNothing` |
| P2 | `Fab.tapeOut`, `_buyParts` | `test_TapeOut_MakesHandsOverAndGradesInOneTransaction`, `test_TapeOut_RefusesAPriceThatNoLongerCoversTapeOutsFee` |
| P3 | `Fab._buyParts`, `tapeOutSponsored` | `test_TapeOut_RevertsWhenTheBemFloatCannotCoverTheChip`, `test_Sponsored_RevertsWhenTheOkbFloatCannotCoverTheFee`, `test_Sponsored_NeverSpendsIncome` |
| M1 | The Fab's two OKB ledgers; no function that takes plain OKB; `creditStrayOkb` | `FabLedgers.fork.t.sol`: `invariant_LedgersAccountForEveryWei`, `invariant_EachLedgerIsOnlyWhatWentIntoIt`; `test_Ledgers_PlainOkbIsRefused`, `test_WithdrawIncome_CannotReachTheFloat` |
| M2 | `Fab.withdrawIncome`, `withdrawFloat`, `rescue`, with the payout address fixed at deploy | `test_WithdrawIncome_OperatorOnlyAndOnlyToPayout`, `test_WithdrawFloat_OperatorOnlyAndOnlyToPayout`, `test_Settings_CannotTouchAMakerAResultOrALesson`, `invariant_PayoutReceivedExactlyWhatWasWithdrawn` |
| M5 | `SilluTreasury` | `SilluTreasury.fork.t.sol` |
| M6 | `Fab._buyParts`, `setMaxBemPerChip` | `test_TapeOut_RefusesABemCostAboveTheCeiling`, `test_TapeOut_AFeeThatJumpsIsStoppedByTheCeiling` |
| T1 | `SilluTreasury` constructor | `test_Supply_CannotBeBoughtOut`, `test_ZeroPriceProcessor_IsExhaustedForOneProtocolFee` |
| O1 | The constructors of `Grader` and `Fab` check each other's addresses and store them for good | `test_Wiring_IsFixedAndPointsAtTheSilluProcessor`, `test_Constructor_RefusesAGraderThatNamesAnotherFab`, `test_Constructor_RefusesACredentialThatNamesAnotherGrader` |
| R1 | `packages/relay/src/signature.ts` `recoverLearner`; `chain.ts` `fabStatics` (the domain read from the Fab); `ratelimit.ts` `enforceRateLimits`, `clientIpKey`, `RateLimiter.hit` | `packages/relay/test`: `signature.test.ts`, `ratelimit.test.ts`, `route.test.ts` |
| R2 | `privy.ts` `verifyPrivy` (both tokens, same user), `linkedWallets`; `signature.ts` `recoverLearner` | `privy.test.ts`, `route.test.ts` |
| R3 | `sender.ts` `Sender.sendNow` (one queue; margin, fee headroom and caller deadline on the block it builds on; simulated from the relay address), `pickEndpoint`, `settlePending` with `stillPasses`, the stored record per relay key, the reset after a rollback (`NONCE_RESET_BLOCKS`); `index.ts` `freeTapeOut` (the caller's deadline) | `sender.test.ts`; `route.test.ts`; `test/audit/relay-audit.test.ts` and `rollback.audit-fork.ts` (served again after a rollback); `test/fork/free-tape-out.fork.test.ts` (a replay is refused with no transaction sent); `test/attack` deadline races |
| R4 | On chain: `Fab.tapeOutSponsored`, `_countFreeChip`. Off chain: `chain.ts` `GAS_LIMIT_CAP`, the sender's fee ceiling | `Fab.fork.t.sol` free-path tests; `sender.test.ts`; `free-tape-out.fork.test.ts` (the dearest chip of lessons 1 to 3 under the ceiling) |
| R5 | `ratelimit.ts` (store error or slow), `privy.ts` `classify` (key list down), `chain.ts` (timeouts, no retries), `schema.ts` `readJsonBody` (8 KB counted while streaming) | `route.test.ts`, `privy.test.ts`, `schema.test.ts` |
| R6 | `sender.ts` only ever encodes `tapeOutSponsored`; the relay has no grading call; `Fab.setFree` refuses a sampled lesson | `test_SetFree_RefusesALessonThatSamplesItsRuns` |
| R7 | `errors.ts` `toRelayError`; `index.ts` `respond`, `refuse` (the body is only a fixed code); `log.ts` `logLine` | `route.test.ts` ("the log line") |
| O3 | The two-step hand-over (`Ownable2Step`); offered on 16 Nov | `test/attack/Wiring.t.sol`: `test_Operator_IsNoLongerTheDeployKey` |
| R8 | `packages/relay/src/index.ts` `fetch`, `config.ts` `freePathOpen` | `route.test.ts`; `test/attack/limits.test.ts` |
| R9 | `ratelimit.ts` `enforceIpMinuteLimit` (Cloudflare's rate-limit binding) | `route.test.ts`; live: 70 quick calls, refused from the 61st |
| R10 | `index.ts` `freeTapeOut` (the order of spending, the give-back on the relay's own failures); `ratelimit.ts` `spendIdentityAndWallet`, `spendIpDay`, `giveBack`, `RateLimiter.giveBack`; `chain.ts` `preCheck` (reads the lesson) | `ratelimit.test.ts`; `test/audit/relay-audit.test.ts` (F2, F3, F4); `test/attack/limits.test.ts` |
| O4 | `CourseRevision.revise`, `_checkResult`; its constructor (the operator must own both) | `CourseRevision.fork.t.sol` (its refusals, on a fork from before the revision); `CourseRevisionRehearsal.fork.t.sol`: `test_AfterTheRevision_ControlIsBackWithTheOperator`, `test_AfterTheRevision_NewLessonsReadBackAsCommitted` |
| O2 | `LessonBook.renounceOwnership` and `Fab.renounceOwnership` revert | `LessonBook.t.sol`: `test_RenounceOwnership_IsDisabled`; `Fab.fork.t.sol`: `test_RenounceOwnership_IsDisabled` |

What the tests do not cover is written at the top of each test file.

## Open checks

- Whether the TapeKit gateway lets a site set a content security policy or frame rules, and
  whether tapekit.org is on the Public Suffix List.
- The embedded-wallet provider's default for signing without a confirmation screen.
- Whether TapeOut publishes the source of its new factory and parts implementations; checked at
  every weekly scan.
- A second reader went through this document and the code on 15 November, before deploy, and a
  security self-audit attacked the live contracts and the relay on forks on 16 November. It was run
  by the same team; no outside auditor has looked yet.
- The four course contracts went live on X Layer mainnet on 16 November, after the review above.
- An audit by a reader who had seen none of the build, working only from a written brief, ran on
  18 November. Its one serious finding is closed by the course revision of 23 November. It was
  still commissioned by the team; no outside auditor has looked yet.
