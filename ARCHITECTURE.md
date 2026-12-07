# Sillu architecture

Sillu (சில்லு, Tamil for "chip") teaches people who are new to TapeOut to design real chips, one
lesson at a time. Every lesson ends in a circuit taped out on TapeOut on X Layer, checked on chain,
and recorded against the wallet that made it.

Status on 16 November 2026: the whole course is live on X Layer mainnet. `SilluTreasury` created the
Sillu processor on 13 November. On 16 November the `LessonBook`, `Credential`, `Grader` and `Fab` went
live, the 16 lessons were added, a reference chip for every lesson was taped out through the Fab and
passed the real Grader on chain, and every lesson went on sale at 0.004 OKB a chip. The relay server
for the free lessons is deployed and closed; the free lessons open with the website. Since 18 November
the operator of the LessonBook and the Fab is the payout wallet. On 23 November the last five lessons
were replaced: a chip with no memory had been shown to pass the memory-bit lesson by replaying its one
stored run, so lessons 12 to 16 were retired and added again as lessons 17 to 21, the first three with
runs picked by a block hash. Section 9 has the detail.

## 0. Live on X Layer mainnet (chain id 196)

| What | Address |
|---|---|
| SilluTreasury | `0x27CD8ceeA211C11Beaa2869A5705637ED65635AD` |
| Sillu processor, circuits (TapeOut processor number 417) | `0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4` |
| Sillu processor, parts | `0x80a7EB72bC4E559c47304Efe6a0f6e73717df5Cb` |
| EvalProbe (runs a chip from a contract and measures it) | `0x544469AD0f6E0655a1f3EffD47b0009d50F701B8` |
| First chip | circuit 1 on the Sillu processor: a NOT gate from one NAND |
| LessonBook | `0xDd0e0ae4aE5103D9aad41fc2a483FcC0eA98A668` |
| Credential | `0x7488BcbFc997737129df58F6A929423df51EE454` |
| Grader | `0xA31268555BF9da44d6efe5F812a2B4A21C48eD9D` |
| Fab | `0x223A525F6C129A56049e91f1469E41474a0E9528` |
| Reference chips | circuits 4 to 19 on the Sillu processor, one for each of the first 16 lessons; 19 is the Sillu-4 computer |
| CourseRevision (ran once, on 23 November; holds no power now) | `0x41a05Ee7Dca342e1c040BFc280D94D4Cd077325b` |

The course is 16 lessons. In the LessonBook they are lessons 1 to 11 and 17 to 21; lessons 12 to 16
there are retired and take no new chip. Chips that passed a retired lesson keep their result and
their credential.

All seven contracts are source-verified on Sourcify (exact match). The OKX explorer shows no source
tab for them. Every transaction of the deploys, the seeding and the revision is listed in
[packages/contracts/deployments/xlayer-mainnet.json](packages/contracts/deployments/xlayer-mainnet.json).

Check it yourself with no wallet and no keys: ask the Sillu processor to run chip 1.

```bash
cast call 0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4 "eval(uint256,bytes)(bytes)" 1 0x00 --rpc-url https://xlayerrpc.okx.com
```

It answers `0x01`: NOT 0 is 1.

Ask the Grader who made chip 19, the Sillu-4 computer that passed the last lesson as first added
(lesson 16, now lesson 21 with the same tests), then give that computer one instruction,
`LDI 1` (opcode 1, operand 1, packed as 0x09), from a cleared machine:

```bash
cast call 0xA31268555BF9da44d6efe5F812a2B4A21C48eD9D "passedBy(uint256)(address)" 19 --rpc-url https://xlayerrpc.okx.com
cast call 0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4 "step(uint256,bytes,bytes)(bytes,bytes)" 19 0x 0x09 --rpc-url https://xlayerrpc.okx.com
```

The first answers the address that made the chip. The second answers `0x1100` twice, the new
memory and the outputs: program counter 1, accumulator 1, carry flag 0.

## 1. The pieces

```mermaid
flowchart LR
    learner([Learner's browser])
    relay[Relay server]
    subgraph sillu["Sillu contracts on X Layer"]
        fab[Fab]
        grader[Grader]
        book[LessonBook]
        cred[Credential]
        treasury[SilluTreasury]
    end
    subgraph tapeout["TapeOut on X Layer"]
        factory[Processor factory]
        parts["Sillu processor, parts"]
        circuits["Sillu processor, circuits"]
        bem[(BEM token)]
    end
    learner -- "paid lesson: tapeOut + OKB" --> fab
    learner -- "free lesson: signed design" --> relay
    relay -- "tapeOutSponsored" --> fab
    fab -- "buy parts, pay BEM" --> parts
    fab -- "tapeout, pay 0.0013 OKB" --> circuits
    fab -- "submit" --> grader
    grader -- "read lesson and tests" --> book
    grader -- "eval / step" --> circuits
    grader -- "issue" --> cred
    treasury -- "created the processor" --> factory
    parts -- "part income" --> treasury
    learner -. "free reads: verify any chip" .-> circuits
```

| Contract | Job | Holds money | Who can change it |
|---|---|---|---|
| `SilluTreasury` | Created the Sillu processor and is its creator for good. Forwards the processor's part income to one fixed payout address. | Passes BEM through | Nobody. No owner, no admin. |
| `LessonBook` | The list of lessons: pin counts, limits, and the tests a chip must pass, stored on chain. | No | The operator can add a lesson and retire one. A lesson can never be edited. |
| `Fab` | The only door to a Sillu chip. Buys the parts, tapes out, records who made the chip, hands it over, and sends it to the Grader. Pays TapeOut's fees from a float. | BEM float, OKB float, OKB income | The operator sets lesson prices, which lessons are free, the daily free cap, the relay address and a ceiling on one chip's BEM cost, can pause it, and can withdraw income and float. It cannot change who made a chip. |
| `Grader` | Runs a chip against its lesson's tests on chain and records the result. Marks the first chip of each design. Keeps the smallest passing chip per lesson. | No | Nobody. A result, once written, stays. |
| `Credential` | One non-transferable token per learner per lesson passed. | No | Nobody. Only the Grader can issue, and nothing can revoke. |

None of the five is upgradeable. Their addresses are fixed into each other at deploy: the Grader's
constructor checks that the Credential names it, the Fab's checks that the Grader names it, and a
deployment where they do not cannot exist. A change of rules means new contracts beside the old
ones, whose records stay valid.

A change of lessons means new lessons beside the old ones. The revision of 23 November was made by
`CourseRevision`, a contract that can do one thing once: after the operator offered it the LessonBook
and the Fab, anyone could send it the five lessons it had committed to by hash at deploy, and in that
one transaction it took both contracts, added the lessons, priced them, retired the old five, raised
the Fab's BEM ceiling, offered both contracts back to the operator and read every change back. It has
no other function that writes and holds no money. The operator accepted both back the same day.

The relay server exists only for the free lessons. It checks who is asking, then submits the
learner's signed design and pays the gas. It holds no power over results: it cannot name a chip's
maker, pass a chip, or move the float. The paid path does not touch it.

The relay is a Cloudflare Worker in `packages/relay`, deployed at
`https://sillu-relay.ramakrishnanhulk20.workers.dev` and closed: its `FREE_PATH_OPEN` switch is off,
so it refuses every free tape-out before reading it. Learners
sign in through Privy (Google or email), which gives them a wallet in the browser. For each request
the relay checks the Privy access and identity tokens against Privy's published keys, recovers the
signer of the design under the domain read from the Fab, requires that signer to be a wallet of the
signed-in learner, counts the request per learner, per wallet and per network address in Cloudflare
Durable Objects, checks every condition the Fab will check, simulates the call, and only then sends
it from its own wallet, one transaction at a time. Any failure answers a fixed code and sends
nothing. It refuses a design that expires within 60 seconds, and limits every route per client address
before any sign-in. Its wallet is `0x0DfB6b2f8De9F28d90798381C34076450cb09114`, whose key exists only
in Cloudflare's secret store, and the Fab names it as its relay. The free path opens when the switch
is turned on, the daily cap is set above zero and the floats are funded.

| Endpoint | What it does |
|---|---|
| `POST /v1/free-tape-out` | Headers `Authorization: Bearer <Privy access token>` and `privy-id-token`. Body `{ design, signature, netlist }`. Answers `{ txHash, circuitId }` once mined, or `{ error: CODE }` |
| `GET /v1/health` | 200 when the RPC and both Durable Objects answer |

## 2. One lesson, end to end

A new learner, signed in with Google, passes the first lesson without holding any coin.

```mermaid
sequenceDiagram
    participant L as Learner's browser
    participant R as Relay server
    participant F as Fab
    participant T as TapeOut processor
    participant G as Grader
    participant C as Credential
    L->>L: wire one NAND into a NOT gate, simulate it
    L->>L: sign the design (learner, lesson, netlist hash, pins, nonce, deadline)
    L->>R: signed design + netlist
    R->>R: check identity and rate limits, simulate the call
    R->>F: tapeOutSponsored with the design, signature and netlist
    F->>F: check signature, lesson, free tries, daily cap
    F->>T: mint parts (BEM from the float)
    F->>T: tapeout (0.0013 OKB from the float)
    T-->>F: circuit id, chip minted to the Fab
    F->>F: record the learner as the chip's maker
    F->>T: transfer the chip to the learner
    F->>G: submit(circuit id, netlist)
    G->>F: who made this chip, for which lesson?
    G->>T: eval on every input of the lesson
    G->>C: issue(learner, lesson, circuit id)
    C-->>L: credential, readable by anyone
```

Lessons small enough to test on every stored run are checked inside the same transaction as the
tape-out, so the learner sees the result at once. Wider lessons (the 4-bit adder, the ALU, the
computer) are checked in one or more later calls that anyone may send, on runs picked by the hash
of a block that did not exist when the chip was taped out.

## 3. What depends on what

```mermaid
flowchart TD
    cred[Credential] --> grader[Grader]
    cred --> book[LessonBook]
    grader --> book
    grader --> fab[Fab]
    grader --> circuits[TapeOut circuits]
    fab --> book
    fab --> parts[TapeOut parts]
    fab --> circuits
    fab --> bem[BEM token]
    treasury[SilluTreasury] --> factory[TapeOut factory]
    parts --> treasury
    circuits --> factory
```

Read an arrow as "needs". The Credential trusts only the Grader. The Grader trusts only the Fab for
who made a chip, and TapeOut for what the chip computes. The Fab and Grader are deployed as a pair
that name each other, so neither can be swapped out from under the other.

## 4. TapeOut, as Sillu uses it

Everything here was read from TapeOut's contracts or measured on a fork of X Layer on 12 and 13 Nov
2026. TapeOut's factory and its BEM-priced parts contract are not source-verified on the explorer,
so their behaviour is pinned by `test/TapeOutUpstream.fork.t.sol`, which fails first if they change.

| Call | What it does for Sillu | Cost |
|---|---|---|
| `factory.createCPU(name, symbol, story, supply, mintPrice)` | Creates the Sillu processor, once, through `SilluTreasury` | 0.1 BEM |
| `parts.mint(id, amount)` | Buys NAND (id 0) or LATCH (id 1) parts for one chip | part price x amount + 0.01 BEM per purchase |
| `circuits.tapeout(netlist, nIn, nOut)` | Burns the parts, stores the netlist for good, mints the chip | 0.0013 OKB |
| `circuits.eval(id, inputs)` / `step(id, state, inputs)` | Runs a chip. Free as a read; from a contract about 2,350 gas per gate plus about 43,000 per reused chip inside on a first run | gas only |
| `circuits.netlist(id)` / `circuitInfo(id)` | The chip's wiring and size, for the verify page and the Grader | free |

Factory `0x1f09DAeFA827f02CBb40967cc91b259763760761`, BEM `0x60e62Efa9405d6873C5deaBD4E6CC91c25363952`.
The Sillu processor's part price is one BEM base unit (0.00000001 BEM) with a supply of 10^24. It is
not zero because, on TapeOut, one purchase of any size carries one flat fee and the count of parts
ever minted never goes down: at a price of zero a stranger could take the whole supply for one fee
and no lesson could run again.

Sillu reads netlists with one small library, `NetlistReader`, shared by the Fab (to count the parts
a chip burns) and the Grader (to find the chips it reuses). Its record lengths are TapeOut's. A test
runs it over chips strangers taped out on live processors and requires the sizes TapeOut itself
stored: 90 chips, 32 of them reusing another chip, on 13 Nov 2026.

## 5. Interfaces

All five are live on X Layer and final: none can be upgraded, so these are their interfaces for good.
The code is in `packages/contracts/src`.

### SilluTreasury

```solidity
constructor(ICircuitFactory factory, address payout, string name, string symbol, string story, uint256 supply, uint256 mintPrice)
function createProcessor() external                       // once; caller pays 0.1 BEM by allowance
function withdrawIncome() external returns (uint256)      // anyone; BEM goes to payout only
function rescue(IERC20 token) external returns (uint256)  // anyone; any stray token goes to payout only
function transistors() external view returns (ITransistors)
function circuits() external view returns (ICircuits)
```

### LessonBook

```solidity
struct Lesson {
    uint32 nIn;             // input pins
    uint32 nOut;            // output pins
    bool stateful;          // false: no memory, each run is one row. true: stepped through each run
    uint32 runs;            // runs stored in the test data
    uint32 tests;           // runs checked per grading; 0 means every run, inside the tape-out
    uint32 fixedTests;      // how many of those are the lesson's chosen cases, checked first
    uint32 beats;           // rows per run
    uint32 maxParts;        // most NAND + LATCH parts the chip itself may burn
    uint32 maxGates;        // most gates, counted through reuse (a memory bit is a gate)
    uint32 maxStateBits;    // most memory bits, counted through reuse; 0 for a lesson without memory
    uint32 maxReuses;       // most reused chips inside, at every level
    uint32 maxNetlistBytes; // longest netlist accepted
    uint32 gasPerBeat;      // gas the chip is given for one beat, the same whoever calls
    bool retired;
}
function addLesson(string name, Lesson spec, bytes tests, uint256[] required) external returns (uint256 lessonId) // operator
function retire(uint256 lessonId) external                                                                       // operator
function lessonCount() external view returns (uint256)     // lesson ids run from 1
function lessonExists(uint256 lessonId) external view returns (bool)
function lesson(uint256 lessonId) external view returns (Lesson memory)
function nameOf(uint256 lessonId) external view returns (string memory)
function requiredLessons(uint256 lessonId) external view returns (uint256[] memory)
function rowsOf(uint256 lessonId) external view returns (bytes memory)   // the whole test table
function expected(uint256 lessonId, uint256 run, uint256 beat) external view returns (bytes memory inputs, bytes memory outputs)
```

Test data is a table of rows. A row is the input bits, least significant bit first in
`ceil(nIn / 8)` bytes, then the expected output bits packed the same way. A run is `beats` rows in
order. A lesson's name may hold only letters, digits, spaces and hyphens, because it is printed
into token metadata as it stands.

### Fab

```solidity
struct Design { address learner; uint256 lessonId; bytes32 netlistHash; uint32 nIn; uint32 nOut; uint256 nonce; uint256 deadline; }

function tapeOut(uint256 lessonId, bytes netlist, uint32 nIn, uint32 nOut) external payable returns (uint256 circuitId)
function tapeOutSponsored(Design design, bytes signature, bytes netlist) external returns (uint256 circuitId) // relay only
function designDigest(Design design) external view returns (bytes32)      // what the learner signs (EIP-712, "Sillu Fab", version 1)
function chipOf(uint256 circuitId) external view returns (address maker, uint256 lessonId)
function makerOf(uint256 circuitId) external view returns (address)
function lessonOf(uint256 circuitId) external view returns (uint256)
function priceOf(uint256 lessonId) external view returns (uint256)        // OKB, what a learner pays; 0 = not for sale
function isFree(uint256 lessonId) external view returns (bool)
function freeTriesPerLesson() external view returns (uint256)             // fixed at deploy
function freeTriesLeft(address learner, uint256 lessonId) external view returns (uint256)
function freeTriesUsed(address learner, uint256 lessonId) external view returns (uint256) // also the nonce the next signature must carry
function okbIncome() / okbFloat() / maxBemPerChip() / relay() / dailyFreeCap() / freeChipsToday() external view

function fundOkbFloat() external payable                                  // anyone
function creditStrayOkb() external                                        // anyone; forced OKB joins the float
function rescue(IERC20 token) external                                    // anyone; any token but BEM goes to payout
function setPrice(uint256 lessonId, uint256 price) external               // operator
function setFree(uint256 lessonId, bool free) external                    // operator
function setDailyFreeCap(uint64 chips) external                           // operator
function setRelay(address relay) external                                 // operator
function setMaxBemPerChip(uint256 amount) external                        // operator
function pause() external / function unpause() external                   // operator
function withdrawIncome(uint256 amount) external                          // operator, to payout
function withdrawFloat(uint256 okb, uint256 bem) external                 // operator, to payout

event ChipTapedOut(address indexed maker, uint256 indexed lessonId, uint256 indexed circuitId, bool sponsored, uint256 nandParts, uint256 latchParts);
```

A fresh Fab spends nothing: no relay, a daily free cap of zero, a BEM ceiling of zero and no prices,
until the operator sets them.

### Grader

A chip is known to the Grader by its circuit id on the Sillu processor. There is no separate
submission number.

```solidity
function submit(uint256 circuitId, bytes netlist) external returns (Status)        // Fab only
function grade(uint256 circuitId) external returns (Status)   // anyone; runs as many tests as the gas allows, stores its place
function gasToFinish(uint256 circuitId) external view returns (uint256)             // upper bound for one call to finish
function statusOf(uint256 circuitId) external view returns (Status status, uint32 testsDone, uint32 testsTotal)
function chip(uint256 circuitId) external view returns (Chip memory)
function passedBy(uint256 circuitId) external view returns (address learner)        // zero if the chip has not passed
function passOf(address learner, uint256 lessonId) external view returns (uint256 circuitId)
function passesOf(address learner) external view returns (Pass[] memory)
function designOf(uint256 circuitId) external view returns (bytes32)
function firstOfDesign(uint256 lessonId, bytes32 design) external view returns (uint256 circuitId) // per lesson
function sameDesignAs(uint256 circuitId) external view returns (uint256 earlierCircuitId) // zero if it is the first of its design
function recordOf(uint256 lessonId) external view returns (Record memory)

enum Status { None, Waiting, Running, Passed, Failed, Expired }
struct Chip { address learner; uint256 lessonId; Status status; uint64 seedBlock; uint32 testsDone; uint32 testsTotal; uint32 beatsDone; uint32 gates; uint32 reuses; }
struct Pass { uint256 lessonId; uint256 circuitId; uint64 seedBlock; uint32 testsRun; uint32 gates; uint256 sameDesignAs; }
struct Record { uint256 circuitId; address holder; uint32 gates; }

event Submitted(uint256 indexed circuitId, address indexed learner, uint256 indexed lessonId, uint256 sameDesignAs);
event Graded(uint256 indexed circuitId, address indexed learner, uint256 indexed lessonId, Status status, uint32 testsRun, uint32 failedRun, uint32 failedBeat);
event GradingPaused(uint256 indexed circuitId, uint32 testsDone, uint32 beatsDone);
event RecordSet(uint256 indexed lessonId, uint256 indexed circuitId, address indexed holder, uint32 gates);
```

How the tests of a sampled lesson are picked, so that anyone can work out which runs a chip was
checked on:

```
seed      = keccak256(abi.encode(blockhash(seedBlock), circuitId))
test k    = run k                                              for k below fixedTests
test k    = run fixedTests + uint256(keccak256(abi.encode(seed, k))) % (runs - fixedTests)   otherwise
```

`seedBlock` is the block after the tape-out. Its hash is read with `BLOCKHASH` for 256 blocks and
from X Layer's block-hash history (EIP-2935) up to 8,191 blocks. After that the chip expires.

### Credential

```solidity
function issue(address learner, uint256 lessonId, uint256 circuitId) external returns (uint256 tokenId) // Grader only
function tokenOf(address learner, uint256 lessonId) external view returns (uint256 tokenId)
function passOf(uint256 tokenId) external view returns (Pass memory)     // lesson and chip
function locked(uint256 tokenId) external view returns (bool)            // ERC-5192: always true
function tokenURI(uint256 tokenId) external view returns (string memory) // JSON and SVG built on chain
```

## 6. What the app reads and writes

| Screen | Reads | Writes |
|---|---|---|
| Landing | `Grader` events for chips passed and distinct makers, minus the team's own wallets; `recordOf` per lesson | none |
| Lesson | The course in order: `LessonBook.lessonCount`, then `lesson(id).retired`, `nameOf` and `requiredLessons` for each id, never a fixed list of ids. For one lesson: `LessonBook.lesson`, `rowsOf` (to run the same tests in the browser), `Fab.priceOf`, `isFree`, `freeTriesLeft`, `freeTriesUsed` (the nonce to sign). For a lesson that allows reuse: `Grader.passesOf` for the signed-in wallet, then `circuits.netlist` and `circuitInfo` of each chip it passed, which become the blocks the learner may place; a chip is weighed against the lesson's limits in the browser the way the Grader weighs it | free: an EIP-712 `Design` signature, sent to the relay. Paid: `Fab.tapeOut` with the price in OKB |
| Course (`/lessons/`) | `LessonBook.lesson`, `nameOf` and `requiredLessons`, `Fab.priceOf` and `isFree` for every lesson; for a signed-in learner `Grader.passesOf`, then `circuits.netlist` and `circuits.circuitInfo` to draw the chips they made | none |
| Result | `Grader.statusOf`; for a sampled lesson the app calls `grade` with a gas limit it chooses, up to `gasToFinish`, and again if it stopped early | `Grader.grade` (anyone) |
| Verify (`/verify/`, no wallet, no sign-in) | From each public endpoint on its own: `Grader.passesOf(address)` (each pass carries `sameDesignAs`), then `LessonBook.lesson` and `nameOf`, `circuits.netlist` and `circuitInfo` for every chip and whatever it reuses, and `Grader.chip` for any reused chip the wallet did not pass itself. For the chip on show: `LessonBook.rowsOf`, then up to 64 beats of `circuits.eval` or `step` in one `Multicall3.aggregate3` read per endpoint, each answer held against the stored row; `Credential.tokenOf` and `tokenURI` for the picture; one `eval` or `step` per press of a switch | none |
| Docs (`/docs/`) | Static pages. Two pieces read live: the lesson table (`LessonBook.lesson`, `nameOf`, `requiredLessons`, `Fab.priceOf`, `isFree`) and the line on the free path (`Fab.dailyFreeCap`, `freeChipsToday`, `freeTriesPerLesson`, `paused`). Search runs in the browser over a file written at build time | none |
| Records | `Grader.recordOf` for every lesson | none |

The app must send `grade` and `tapeOut` with a gas limit it sets itself. A wallet's own estimate
finds the least gas at which a call does not revert, and `grade` does not revert when it only gets
part of the way.

## 7. Money

| Flow | Coin | From | To |
|---|---|---|---|
| Lesson price (paid lessons) | OKB | learner | Fab: 0.0013 goes on to TapeOut as the tape-out fee, the rest is Sillu's income |
| Protocol fee per parts purchase (0.01 BEM) | BEM | Fab's BEM float | TapeOut, which burns half |
| Part price (one base unit per part) | BEM | Fab's BEM float | `SilluTreasury`, then the payout address |
| Tape-out fee on free lessons (0.0013 OKB) | OKB | Fab's OKB float | TapeOut |
| Gas on free lessons | OKB | the relay's own wallet | X Layer |

The Fab keeps three ledgers that never mix: OKB income, OKB float, and BEM float (its whole BEM
balance). A learner on the paid path holds only OKB. A learner on the free path holds nothing.
Income and float can leave only to one payout address fixed at deploy.

Measured cost of a chip in TapeOut's fees, whatever its size: 0.01 BEM + 0.0013 OKB when it burns
one kind of part, 0.02 BEM + 0.0013 OKB when it burns both, 0.0013 OKB when it only reuses other
chips. The 16-lesson course is 0.18 BEM + 0.0208 OKB.

## 8. What Sillu proves, and what it does not

A credential says: this wallet taped out this chip through the Fab, and the chip passed this
lesson's tests on these runs at this block. Anyone can run the chip again for free and get the
same answers.

It does not say who drew the design. Every netlist on TapeOut is public, so a design can be copied.
Sillu does not hide that: the Grader records the first chip of each distinct design, and a later
identical one is shown as "same design as" the earlier chip, in its pass record and in its token's
metadata. Two makers who wire the same thing from their own reused chips are seen as one design,
because a reused chip is compared by its own design and not by its id. A design changed by one gate
is a new design, and so is one with a gate's two inputs swapped: the marker compares bytes. It
works per lesson, so the same design submitted to another lesson is that lesson's own first. A copy
still passes and still earns a credential; it never holds a lesson's record. Between two chips with
as many gates, the record goes to the one submitted first, whichever was graded first.

For wide lessons the tests are a sample, and section 9 states for each one how many it runs and what
that catches. The full list of limits is in
[docs/security/threat-model.md](docs/security/threat-model.md), which also maps every rule to the
function that enforces it and the test that shows it.

## 9. The course, measured

Lessons 1 to 11 from `test/Course.fork.t.sol` on a fork of X Layer, 15 Nov 2026; lessons 12 to 16
from `test/CourseRevisionRehearsal.fork.t.sol`, 23 Nov 2026, the dearest of eight block hashes. The
reference chips go through the real Fab and Grader. Gas is counted inside the call; a real
transaction adds its base cost and calldata. The first column is the lesson's place in the course,
the second its id in the LessonBook. The text of this section names a lesson by its place in the
course.

| # | Id | Lesson | Pins in/out | Tests | Limits: parts / gates / memory bits / reuses | Tape-out gas | Grading gas |
|---|---|---|---|---|---|---|---|
| 1 | 1 | NOT gate | 1 / 1 | all 2 inputs | 8 / 8 / 0 / 0 | 1,000,062 | in the tape-out |
| 2 | 2 | AND gate | 2 / 1 | all 4 | 8 / 8 / 0 / 0 | 860,269 | in the tape-out |
| 3 | 3 | OR gate | 2 / 1 | all 4 | 8 / 8 / 0 / 0 | 873,321 | in the tape-out |
| 4 | 4 | XOR gate | 2 / 1 | all 4 | 12 / 12 / 0 / 0 | 885,593 | in the tape-out |
| 5 | 5 | Multiplexer | 3 / 1 | all 8 | 12 / 12 / 0 / 0 | 976,320 | in the tape-out |
| 6 | 6 | Half adder | 2 / 2 | all 4 | 16 / 16 / 0 / 0 | 900,314 | in the tape-out |
| 7 | 7 | Full adder | 3 / 2 | all 8 | 24 / 24 / 0 / 0 | 1,088,312 | in the tape-out |
| 8 | 8 | 4-bit adder | 9 / 5 | 24 of 512: 8 chosen, 16 by block hash | 96 / 96 / 0 / 8 | 709,093 | 6,274,746 |
| 9 | 9 | Incrementer | 4 / 4 | all 16 | 32 / 32 / 0 / 0 | 1,622,518 | in the tape-out |
| 10 | 10 | Zero detector | 4 / 1 | all 16 | 24 / 24 / 0 / 0 | 1,399,472 | in the tape-out |
| 11 | 11 | Instruction decoder | 3 / 6 | all 8 | 48 / 48 / 0 / 0 | 1,402,109 | in the tape-out |
| 12 | 17 | Memory bit | 2 / 1 | 3 runs of 12 beats: 1 chosen, 2 of 31 by block hash | 16 / 16 / 4 / 0 | 635,500 | 1,455,455 |
| 13 | 18 | 4-bit register | 5 / 4 | 3 runs of 16 beats: 1 chosen, 2 of 31 by block hash | 32 / 64 / 8 / 8 | 553,934 | 10,441,209 |
| 14 | 19 | 4-bit counter | 1 / 4 | 4 runs of 20 beats: 2 chosen, 2 of 30 by block hash | 48 / 64 / 8 / 4 | 700,637 | 9,645,562 |
| 15 | 20 | ALU | 12 / 5 | 24 of 2,048: 8 chosen, 16 by block hash | 128 / 192 / 0 / 12 | 796,725 | 10,338,922 |
| 16 | 21 | Sillu-4 computer | 7 / 9 | 3 programs of 16 instructions: 2 chosen, 1 of 30 by block hash | 96 / 352 / 18 / 20 | 874,408 | 35,245,516 |

The whole course is about 89M gas, 0.0018 OKB at X Layer's 0.02 gwei. Each lesson requires the one
before it: lesson 17 requires 11, and 18 to 21 each require the id before.

What the sampled lessons catch. In lessons 8 and 15 a chip that is right on the eight chosen cases
and wrong on a share p of the other inputs passes with chance (1 - p)^16: 18 percent at p = 0.10,
1 percent at p = 0.25, and 97 percent for a chip wrong on a single input. A test builds an adder
wrong on one input in eight and checks, over 40 block hashes, that it fails exactly when the rule
above says a sampled run hits a wrong input (it was caught on more than 30 of the 40). In lesson 16
the two chosen programs between them run every opcode and take and skip each kind of jump; the
third is one of 30 recorded random programs, drawn by block hash. A computer that runs both chosen
programs right and gets a share p of the 30 random ones wrong passes with chance 1 - p: 90 percent
at p = 0.10, 97 percent when only one of the 30 is wrong. Lesson 16 is a strong check of every
instruction and a weak check of rare combinations, and the course says so.

The lessons with memory, 12 to 14. A chip with memory answers a run of beats, and a run that is
stored on chain is public. As first added, each of these lessons stored one run, and a chip with no
memory at all passed the memory bit by playing that run's answers back from a 4-bit shift register.
Each now stores 32 runs from a cleared chip whose expected answers all differ, so a chip that ignores
its inputs matches at most one of them. The hand-made runs are always checked: one for the memory bit
and the register, two for the counter, whose first counts past fifteen and around and whose second
resets from fourteen and from one. Two more runs are picked by the hash of the block after the chip
is made. The drawn runs come from a seed phrase in `script/course/Course.sol`, so anyone can rebuild
them; the counter's reset pin is high one beat in eight, so its drawn runs count into the high bits
before they reset. A chip right on the always-checked runs and on k of the n drawn runs passes with
chance (k / n)^2: never at k = 0, about 27 percent at half, about 94 percent at all but one.
`test/WrongChips.fork.t.sol` runs 36 deliberately wrong memory bits, registers and counters, each
with one named behaviour broken, against the stored runs: every one fails an always-checked run. The
first version of the counter's runs did not pass that check (a counter whose top bit ignored reset
answered all of them) and was corrected before it went on chain. What this does not catch: a wrong
chip outside that list that happens to be right on the always-checked runs and on most drawn ones.

The gas a chip is given per beat is 4,000 per gate allowed, plus 90,000 per reused chip allowed,
plus 2,200 per memory bit allowed for each reused chip allowed, plus 100,000. For a lesson graded
inside its tape-out it is held to that lesson's share of 15M. Memory carries its own term because
TapeOut copies a chip's memory bit by bit at every level of reuse on each beat. `test/Allowance.fork.t.sol`
builds the dearest chips each lesson's limits allow (long chains of gates, the deepest nesting, the
widest reuse, reused chips with the widest pins in the course, all memory at the bottom of the
deepest nesting) and runs each cold: every live lesson's allowance is at least 1.5 times the dearest,
from 1.68 for the ALU and 1.70 for the 4-bit adder to 3.75 for the smallest lessons. The lessons
with memory are no longer graded inside the tape-out, so they get the full formula: 2.86 for the
memory bit, 1.95 for the register, 1.98 for the counter (`test/RevisedAllowance.fork.t.sol`). A run that still outruns its
allowance fails, and a grading call that cannot hand the full allowance over stops without writing
a result.

`gasToFinish` counts every beat at its full allowance, so it is a loose upper bound: about 205M for
the Sillu-4 computer from the start, against 35M actually used, and about 70M for the counter against
10M. The app grades the computer with a gas limit of its own choosing, 60M is plenty, and the others
with 20M, and calls again if the grading pauses.

Other measured numbers:

| What | Gas |
|---|---|
| Create the treasury, then the processor | 1,247,379 + 888,896 |
| Deploy LessonBook, Credential, Grader and Fab | 9,868,980 |
| Add the 16 lessons (9,460 bytes of test tables) and set their prices | 10,729,200 |
| The course revision: deploy `CourseRevision`, then its one run (five lessons, 13,988 bytes of calldata) | 1,892,403 + 8,908,159 |
| Buy the parts for one chip | about 191,000 per purchase |
| Run a one-gate chip from a contract | 30,123 first in a transaction, 11,819 after |
| Run the 4-bit adder (4 reused full adders) | 264,664 first |
| Run one step of the Sillu-4 computer (168 gates, 9 reused chips) | 781,291 first |
| Record a first pass, with the lesson's record and the credential | 331,155 |

X Layer makes a block every second, serves the last 8,191 block hashes on chain (EIP-2935), and
gives a free read about 50M gas.
