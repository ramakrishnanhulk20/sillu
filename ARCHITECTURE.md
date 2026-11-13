# Sillu architecture

Sillu (சில்லு, Tamil for "chip") teaches people who are new to TapeOut to design real chips, one
lesson at a time. Every lesson ends in a circuit taped out on TapeOut on X Layer, checked on chain,
and recorded against the wallet that made it.

Status on 13 November 2026: `SilluTreasury` is live on X Layer mainnet. It created the Sillu
processor, the first chip was taped out on it, and a contract ran that chip in one transaction
(addresses below). The reference chips for all 16 lessons are built and measured on a fork of
mainnet. `LessonBook`, `Fab`, `Grader` and `Credential` are the design below; their code is written
against it next and none of them is deployed yet.

## 0. Live on X Layer mainnet (chain id 196)

| What | Address |
|---|---|
| SilluTreasury | `0x27CD8ceeA211C11Beaa2869A5705637ED65635AD` |
| Sillu processor, circuits (TapeOut processor number 417) | `0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4` |
| Sillu processor, parts | `0x80a7EB72bC4E559c47304Efe6a0f6e73717df5Cb` |
| EvalProbe (runs a chip from a contract and measures it) | `0x544469AD0f6E0655a1f3EffD47b0009d50F701B8` |
| First chip | circuit 1 on the Sillu processor: a NOT gate from one NAND |

`SilluTreasury` and `EvalProbe` are source-verified on Sourcify (exact match). They are not yet
verified on the OKX explorer itself. Every transaction of the first run is listed in
[packages/contracts/deployments/xlayer-mainnet.json](packages/contracts/deployments/xlayer-mainnet.json).

Check it yourself with no wallet and no keys: ask the Sillu processor to run chip 1.

```bash
cast call 0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4 "eval(uint256,bytes)(bytes)" 1 0x00 --rpc-url https://xlayerrpc.okx.com
```

It answers `0x01`: NOT 0 is 1.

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
| `Fab` | The only door to a Sillu chip. Buys the parts, tapes out, records who made the chip, hands it over, and sends it to the Grader. Pays TapeOut's fees from a float. | BEM float, OKB float, OKB income | The operator sets lesson prices, which lessons are free, the daily free cap and the relay address, can pause it, and can withdraw income and float. It cannot change who made a chip. |
| `Grader` | Runs a chip against its lesson's tests on chain and records the result. Keeps the smallest passing chip per lesson. | No | Nobody. A result, once written, stays. |
| `Credential` | One non-transferable token per learner per lesson passed. | No | Nobody. Only the Grader can issue, and nothing can revoke. |

None of the five is upgradeable. Their addresses are fixed into each other at deploy. A change of
rules means new contracts beside the old ones, whose records stay valid.

The relay server exists only for the free lessons. It checks who is asking, then submits the
learner's signed design and pays the gas. It holds no power over results: it cannot name a chip's
author, pass a chip, or move the float. The paid path does not touch it.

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
    L->>L: sign the design (lesson, netlist hash, pins, nonce, deadline)
    L->>R: signed design + netlist
    R->>R: check identity and rate limits, simulate the call
    R->>F: tapeOutSponsored(design, signature, netlist)
    F->>F: check signature, lesson, free allowance, daily cap
    F->>T: mint parts (BEM from the float)
    F->>T: tapeout (0.0013 OKB from the float)
    T-->>F: circuit id, chip minted to the Fab
    F->>F: record the learner as the chip's maker
    F->>T: transfer the chip to the learner
    F->>G: submit(circuit id, lesson, learner, netlist)
    G->>T: eval on every input of the lesson
    G->>C: issue(learner, lesson, circuit id)
    C-->>L: credential, readable by anyone
```

Lessons small enough to test on every input are checked inside the same transaction as the tape-out,
so the learner sees the result at once. Wider lessons (the 4-bit adder, the ALU, the computer) are
checked in one or more later transactions that anyone may send, on inputs chosen by a block that did
not exist when the chip was taped out.

## 3. What depends on what

```mermaid
flowchart TD
    cred[Credential] --> grader[Grader]
    grader --> book[LessonBook]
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

Everything here was read from TapeOut's contracts or measured on a fork of X Layer on 12 Nov 2026.
TapeOut's factory and its BEM-priced parts contract are not source-verified on the explorer, so
their behaviour is pinned by `test/TapeOutUpstream.fork.t.sol`, which fails first if they change.

| Call | What it does for Sillu | Cost |
|---|---|---|
| `factory.createCPU(name, symbol, story, supply, mintPrice)` | Creates the Sillu processor, once, through `SilluTreasury` | 0.1 BEM |
| `parts.mint(id, amount)` | Buys NAND (id 0) or LATCH (id 1) parts for one chip | part price x amount + 0.01 BEM per purchase |
| `circuits.tapeout(netlist, nIn, nOut)` | Burns the parts, stores the netlist for good, mints the chip | 0.0013 OKB |
| `circuits.eval(id, inputs)` / `step(id, state, inputs)` | Runs a chip. Free as a read; from a contract about 2,250 gas per gate plus about 30,000 per reused chip inside | gas only |
| `circuits.netlist(id)` / `circuitInfo(id)` | The chip's wiring and size, for the verify page and the Grader | free |

Factory `0x1f09DAeFA827f02CBb40967cc91b259763760761`, BEM `0x60e62Efa9405d6873C5deaBD4E6CC91c25363952`.
The Sillu processor's part price is one BEM base unit (0.00000001 BEM) with a supply of 10^24. It is
not zero because, on TapeOut, one purchase of any size carries one flat fee and the count of parts
ever minted never goes down: at a price of zero a stranger could take the whole supply for one fee
and no lesson could run again.

## 5. Interfaces

Planned signatures. `SilluTreasury` is final; the others can still move until they are deployed, and
this file moves with them.

### SilluTreasury (written, tested)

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
    bool stateful;          // false: a truth table. true: recorded runs over several beats
    uint32 tests;           // rows or runs checked per grading; 0 means every one
    uint32 fixedTests;      // how many of those are the lesson's chosen cases, run first
    uint32 beats;           // beats per run (stateful lessons)
    uint32 maxParts;        // most NAND + LATCH parts the chip itself may burn
    uint32 maxGates;        // most gates, counted through reuse
    uint32 maxReuses;       // most reused chips inside, at every level
    uint32 maxNetlistBytes; // longest netlist accepted
    uint32 gasPerTest;      // gas the chip is given for one run, the same whoever calls
    address testData;       // the expected outputs, stored on chain
    bool retired;
}
function addLesson(Lesson calldata lesson, bytes calldata testData, uint256[] calldata requires) external returns (uint256 lessonId) // operator
function retire(uint256 lessonId) external                                                                                          // operator
function lesson(uint256 lessonId) external view returns (Lesson memory)
function requiredLessons(uint256 lessonId) external view returns (uint256[] memory)
function expected(uint256 lessonId, uint256 test, uint256 beat) external view returns (bytes memory inputs, bytes memory outputs)
function lessonCount() external view returns (uint256)
```

### Fab

```solidity
struct Design { uint256 lessonId; bytes32 netlistHash; uint32 nIn; uint32 nOut; uint256 nonce; uint256 deadline; }

function tapeOut(uint256 lessonId, bytes calldata netlist, uint32 nIn, uint32 nOut) external payable returns (uint256 circuitId)
function tapeOutSponsored(Design calldata design, bytes calldata signature, bytes calldata netlist) external returns (uint256 circuitId) // relay only
function makerOf(uint256 circuitId) external view returns (address)
function lessonOf(uint256 circuitId) external view returns (uint256)
function priceOf(uint256 lessonId) external view returns (uint256)          // OKB, what a learner pays
function isFree(uint256 lessonId) external view returns (bool)
function freeTriesLeft(address learner, uint256 lessonId) external view returns (uint256)
function nonceUsed(address learner, uint256 nonce) external view returns (bool)

function fundOkbFloat() external payable                                    // anyone
function setPrice(uint256 lessonId, uint256 price) external                 // operator
function setFree(uint256 lessonId, bool free) external                      // operator
function setDailyFreeCap(uint256 chips) external                            // operator
function setRelay(address relay) external                                   // operator
function pause() external / function unpause() external                     // operator
function withdrawIncome(uint256 amount) external                            // operator, to payout
function withdrawFloat(uint256 okb, uint256 bem) external                   // operator, to payout

event ChipTapedOut(address indexed maker, uint256 indexed lessonId, uint256 indexed circuitId, bool sponsored, uint256 nandParts, uint256 latchParts);
```

### Grader

```solidity
function submit(uint256 circuitId, uint256 lessonId, address learner, bytes calldata netlist) external returns (uint256 submissionId) // Fab only
function grade(uint256 submissionId) external returns (Status)   // anyone; runs as many tests as fit, picks up where it stopped
function statusOf(uint256 submissionId) external view returns (Status status, uint32 testsDone, uint32 testsTotal)
function passedBy(uint256 circuitId) external view returns (address learner)      // zero if the chip has not passed
function passOf(address learner, uint256 lessonId) external view returns (uint256 circuitId)
function firstOfDesign(bytes32 designHash) external view returns (uint256 circuitId)
function sameDesignAs(uint256 circuitId) external view returns (uint256 earlierCircuitId) // zero if it is the first of its design
function recordOf(uint256 lessonId) external view returns (uint256 circuitId, address holder, uint32 gates)
function passesOf(address learner) external view returns (Pass[] memory)

enum Status { None, Waiting, Running, Passed, Failed, Expired }
struct Pass { uint256 lessonId; uint256 circuitId; uint64 seedBlock; uint32 testsRun; uint32 gates; uint256 sameDesignAs; }

event Submitted(uint256 indexed submissionId, address indexed learner, uint256 indexed lessonId, uint256 circuitId);
event Graded(uint256 indexed submissionId, address indexed learner, uint256 indexed lessonId, bool passed, uint32 testsRun);
event RecordSet(uint256 indexed lessonId, uint256 indexed circuitId, address indexed holder, uint32 gates);
```

### Credential

```solidity
function issue(address learner, uint256 lessonId, uint256 circuitId) external returns (uint256 tokenId) // Grader only
function tokenOf(address learner, uint256 lessonId) external view returns (uint256 tokenId)
function tokenURI(uint256 tokenId) external view returns (string memory) // built on chain
```

## 6. What the app reads and writes

| Screen | Reads | Writes |
|---|---|---|
| Landing | `Grader` events for chips passed and distinct makers, minus the team's own wallets; `recordOf` per lesson | none |
| Lesson | `LessonBook.lesson`, `expected` (to simulate the same tests in the browser), `Fab.priceOf`, `isFree`, `freeTriesLeft` | free: an EIP-712 `Design` signature, sent to the relay. Paid: `Fab.tapeOut` with the price in OKB |
| Result | `Grader.statusOf`; for wide lessons the app or the relay calls `grade` until it finishes | `Grader.grade` (anyone) |
| My chips | `Grader.passesOf`, `circuits.netlist`, `circuits.circuitInfo` | none |
| Verify (no wallet) | `Grader.passesOf(address)`, `sameDesignAs`, then `circuits.eval` or `step` to run the chip live, from two independent RPC endpoints | none |
| Records | `Grader.recordOf` for every lesson | none |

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

Measured cost of a chip in TapeOut's fees, whatever its size: 0.01 BEM + 0.0013 OKB when it burns
one kind of part, 0.02 BEM + 0.0013 OKB when it burns both, 0.0013 OKB when it only reuses other
chips. The 16-lesson course is 0.18 BEM + 0.0208 OKB.

## 8. What Sillu proves, and what it does not

A credential says: this wallet taped out this chip through the Fab, and the chip passed this
lesson's tests on these inputs at this block. Anyone can run the chip again for free and get the
same answers.

It does not say who drew the design. Every netlist on TapeOut is public, so a design can be copied.
Sillu does not hide that: the Grader records the first chip of each distinct design, and a later
identical one is shown as "same design as" the earlier chip. A copy does not inherit the original's
history.

For wide lessons the tests are a sample, and each lesson states how many it runs. The full list of
limits is in [docs/security/threat-model.md](docs/security/threat-model.md).

## 9. Measured numbers

From `test/Curriculum.fork.t.sol` and `test/Measure.fork.t.sol` on a fork of X Layer, 12 Nov 2026.

| What | Gas |
|---|---|
| Create the treasury, then the processor | 1,247,379 + 888,896 |
| Buy the parts for one chip | about 191,000 per purchase |
| Tape out a chip | 207,000 to 392,000 across the course |
| Run a one-gate chip from a contract | 29,825 first in a transaction, 11,819 after |
| Run the 4-bit adder (4 reused full adders) | 261,848 then 235,342 |
| Run one step of the Sillu-4 computer (168 gates, 9 reused chips) | 778,394 then 709,389 |

X Layer makes a block every second, serves the last 8,191 block hashes on chain (EIP-2935), and
gives a free read about 50M gas.
