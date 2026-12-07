<p align="center">
  <img src="packages/web/public/logo.svg" width="88" height="88" alt="Sillu">
</p>

<h1 align="center">Sillu</h1>

<p align="center">
  A chip school on TapeOut. Sixteen lessons, from one NAND gate to a working computer.<br>
  Every lesson ends with a chip you made, live on X Layer, graded by the chain itself.
</p>

<p align="center">
  <a href="https://sillu.dev">Live app</a> · <a href="https://youtu.be/M_eG-13vwa8">Demo video</a> · <a href="https://19-2-417.tapekit.org/">Read from X Layer</a> · <a href="ARCHITECTURE.md">Architecture</a> · <a href="docs/security/threat-model.md">Threat model</a> · <a href="packages/contracts/deployments/xlayer-mainnet.json">Deployment record</a> · <a href="https://x.com/silluchip">X</a>
</p>

Sillu is the Tamil word for chip, and a chip is what every lesson leaves you with. We help people new
to TapeOut design and tape out their first real chips, one lesson at a time, with no guide to trust
and no grader to trust.

## Where it stands

As of 30 November 2026:

| | |
|---|---|
| Contracts | Live on X Layer mainnet (chain 196) since 16 November 2026. Five contracts, none upgradeable, all source-verified. |
| Course | 16 lessons on chain. Passed end to end once, by the team's own wallet: circuits 4 to 19 on the Sillu processor. |
| Site | Lessons, a course page, a verify page and docs, live at https://sillu.dev since 30 November. The same files are stored on X Layer inside chip 19 and open at https://19-2-417.tapekit.org/ |
| Open to learners | Yes, since 30 November 2026. Lessons 1 to 7 are free, three tries each, signed in with an email or Google; Sillu pays the chip, the parts and the gas, up to 50 free chips a day across all learners. Lessons 8 to 16 cost 0.004 OKB each. |
| Learners outside the team | None yet. |

Everything a reader can check today is in [The two-minute judge path](#the-two-minute-judge-path).

## Live on X Layer mainnet

Sillu's chips live on its own TapeOut processor, number 417.

| What | Where |
|---|---|
| Processor contract, circuits | [`0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4`](https://www.oklink.com/xlayer/address/0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4) |
| Processor contract, parts | [`0x80a7EB72bC4E559c47304Efe6a0f6e73717df5Cb`](https://www.oklink.com/xlayer/address/0x80a7EB72bC4E559c47304Efe6a0f6e73717df5Cb) |
| Circuit 1 | The first chip: a NOT gate made from one NAND |
| Circuits 4 to 19 | The reference chip of each lesson, in course order |
| Circuit 19 | The Sillu-4 computer: 168 gates and 9 memory bits, built from 9 smaller chips |

Sillu's own contracts. Each address links to the explorer; "source" opens the verified source on
Sourcify.

| Contract | Address | Job |
|---|---|---|
| `SilluTreasury` | [`0x27CD8ceeA211C11Beaa2869A5705637ED65635AD`](https://www.oklink.com/xlayer/address/0x27CD8ceeA211C11Beaa2869A5705637ED65635AD) ([source](https://repo.sourcify.dev/196/0x27CD8ceeA211C11Beaa2869A5705637ED65635AD)) | Created the processor and forwards its part income to one fixed address. No owner. |
| `LessonBook` | [`0xDd0e0ae4aE5103D9aad41fc2a483FcC0eA98A668`](https://www.oklink.com/xlayer/address/0xDd0e0ae4aE5103D9aad41fc2a483FcC0eA98A668) ([source](https://repo.sourcify.dev/196/0xDd0e0ae4aE5103D9aad41fc2a483FcC0eA98A668)) | The lessons: pins, limits, and the tests a chip must pass, stored on chain. |
| `Fab` | [`0x223A525F6C129A56049e91f1469E41474a0E9528`](https://www.oklink.com/xlayer/address/0x223A525F6C129A56049e91f1469E41474a0E9528) ([source](https://repo.sourcify.dev/196/0x223A525F6C129A56049e91f1469E41474a0E9528)) | The only door to a Sillu chip. Buys the parts, tapes out, records who made the chip, sends it to the Grader. |
| `Grader` | [`0xA31268555BF9da44d6efe5F812a2B4A21C48eD9D`](https://www.oklink.com/xlayer/address/0xA31268555BF9da44d6efe5F812a2B4A21C48eD9D) ([source](https://repo.sourcify.dev/196/0xA31268555BF9da44d6efe5F812a2B4A21C48eD9D)) | Runs a chip against its lesson's tests on chain and records the result for good. |
| `Credential` | [`0x7488BcbFc997737129df58F6A929423df51EE454`](https://www.oklink.com/xlayer/address/0x7488BcbFc997737129df58F6A929423df51EE454) ([source](https://repo.sourcify.dev/196/0x7488BcbFc997737129df58F6A929423df51EE454)) | One token per learner per lesson passed. It cannot be moved. |
| `EvalProbe` | [`0x544469AD0f6E0655a1f3EffD47b0009d50F701B8`](https://www.oklink.com/xlayer/address/0x544469AD0f6E0655a1f3EffD47b0009d50F701B8) ([source](https://repo.sourcify.dev/196/0x544469AD0f6E0655a1f3EffD47b0009d50F701B8)) | Runs a chip from a contract and measures the gas. |
| `CourseRevision` | [`0x41a05Ee7Dca342e1c040BFc280D94D4Cd077325b`](https://www.oklink.com/xlayer/address/0x41a05Ee7Dca342e1c040BFc280D94D4Cd077325b) ([source](https://repo.sourcify.dev/196/0x41a05Ee7Dca342e1c040BFc280D94D4Cd077325b)) | Replaced five lessons in one transaction on 23 November 2026. It holds no power now. |

TapeOut's contracts that Sillu builds on: the processor factory
[`0x1f09DAeFA827f02CBb40967cc91b259763760761`](https://www.oklink.com/xlayer/address/0x1f09DAeFA827f02CBb40967cc91b259763760761)
and the BEM token
[`0x60e62Efa9405d6873C5deaBD4E6CC91c25363952`](https://www.oklink.com/xlayer/address/0x60e62Efa9405d6873C5deaBD4E6CC91c25363952).

Four transactions worth opening:

| What happened | Transaction |
|---|---|
| A contract runs circuit 1 inside a transaction and checks NOT(0) = 1 | [`0x076d0a0c...2086094`](https://www.oklink.com/xlayer/tx/0x076d0a0c1380f5155a4b5c05f0753f2497a33bb904a8617a57a5747ad2086094) |
| The Sillu-4 computer is taped out as circuit 19 | [`0x40bf673d...e900c51`](https://www.oklink.com/xlayer/tx/0x40bf673dd00b494ec57b0350bbd0c97f826bf435a6e05c2719a36a952e900c51) |
| X Layer grades it: three programs of 16 instructions, 35,294,645 gas in one transaction | [`0xb73a25d1...3e45c04`](https://www.oklink.com/xlayer/tx/0xb73a25d1ce24195ce31ef0564f4dcb7fcfc667ad7971810e37f3a57663e45c04) |
| Five lessons are replaced in one transaction, by a contract that could do nothing else | [`0x953b333c...bab5501`](https://www.oklink.com/xlayer/tx/0x953b333c33c36452279a9bc70a767a0e4b9cd6a6618245037304d651dbab5501) |
| The first free chip: a learner signed in with email makes lesson 1, and the relay pays the gas | [`0xf74586f3...2aefd1b2`](https://www.oklink.com/xlayer/tx/0xf74586f389a780abb247b9386c8fdce263cabbbbfab3c25fab0714492aefd1b2) |

Every transaction of the deploys, the seeding and the revision is in the
[deployment record](packages/contracts/deployments/xlayer-mainnet.json).

## Why it exists

TapeOut puts chip design on a blockchain. You buy two kinds of parts, NAND gates that compute and
LATCH bits that remember, wire them together and tape out: the parts are burned and your circuit
becomes a chip on X Layer that anyone can run.

A newcomer opens that canvas and meets a blank screen. TapeOut's founder wrote in September 2026 that
the entry bar is a bit high and that more beginner guides are needed
([his post](https://x.com/Blonskr/status/2099207253912080783), in Chinese).

Sillu is the way in. It starts with one gate, two switches and a lamp. Each lesson shows you the
finished chip working, lets you build it on a board with a guide beside you, runs the lesson's tests
in your browser, and then tapes your design out for real. Sixteen lessons later the board holds your
own adder, your own register and your own counter, wired into a computer that runs a program.

It also fixes what every course leaves broken: nobody can check what you learned.

| | A course certificate | A Sillu chip |
|---|---|---|
| Who says you passed | The course | X Layer ran your chip on the lesson's tests |
| How a stranger checks it | They ask the course, if they bother | They paste your address into a page, or run one command |
| What is checked | That you finished | That the chip gives the right answers, again, right now |
| Can it be handed to someone else | A PDF can be edited or shared | The credential cannot be moved to another wallet |
| What about copying | Nobody can tell | A design identical to an earlier one is marked as the same design |

## The business in four answers

### What it is

A course of 16 lessons in chip design, and a public record of who passed what. The course is the
product people pay for. The record is free to read, for anyone, without asking us.

### Who uses it, and how we reach them

- **First: people who have just arrived at TapeOut** and want to design circuits, build on them or
  mine with them. They are already in TapeOut's community on X and in its app listings, which is
  where Sillu will be posted. Much of that community works in Chinese, so the lessons, the course
  page and the verify page are in English and Chinese from the first screen.
- **Next: students of digital logic and the people who teach them.** To a teacher a class is a list
  of wallet addresses, and every student's passes can be read with one free call. Class seats paid
  for on chain by a school are designed and not built.
- **Always: whoever needs to check a learner.** Someone hiring, admitting or handing out a role uses
  the verify page and never pays.

Outreach has not started. The site went public on 30 November; invitations go out once the free
lessons are open.

### How it earns

A learner pays one price per chip, in OKB, set per lesson on chain. Every lesson is 0.004 OKB today.
Out of that the Fab pays TapeOut's fees, and Sillu keeps the rest.

| | OKB | BEM |
|---|---|---|
| A learner pays for one chip | 0.004 | none |
| TapeOut's tape-out fee, paid out of that price | 0.0013 | |
| TapeOut's fee on the parts, paid from Sillu's float | | 0.01, or 0.02 for the three chips that need both kinds of part |
| A learner pays for the whole course, first seven lessons free | 0.036 | none |
| TapeOut receives from every learner who finishes | 0.0208 | 0.18 |

The learner never holds BEM. Free lessons cost Sillu the same fees plus the gas, paid from a float in
the Fab under a daily cap. Income so far is zero: `Fab.okbIncome()` reads 0, because nobody outside
the team has made a chip yet.

### Why they pay, and why they come back

- Each lesson needs the one before it, and from lesson 8 a chip is built from the learner's own
  earlier chips. Stopping halfway leaves half a computer.
- Every pass adds to a record that is worth showing, because the person looking at it does not have
  to take the learner's word or ours.
- Each lesson keeps a public record for the smallest chip that passes it. A copy can match a record
  and never take it.

## What you can do

### Learn

- Start with no wallet and no coin. Sign in with Google, email or a wallet such as OKX Wallet.
- Play with a finished chip and answer one question about it before you build anything.
- Build on a board from gates, and from the chips you made in earlier lessons. A guide names the next
  step whenever you ask; the first lesson is walked press by press.
- See every test of the lesson run in your browser before you spend anything.
- Tape out. X Layer makes the chip, runs the same tests itself and records the pass. The first seven
  lessons are marked free, three tries each; the rest are paid in OKB alone.
- Keep a credential for each lesson, with a picture drawn on chain. It cannot be transferred.

### Check someone

- Paste a wallet address into the verify page. It needs no wallet and no sign-in, and costs nothing.
- X Layer lists every chip that wallet passed a lesson with. The page then has the chain run a chip
  again on the lesson's stored tests, asking two public endpoints separately, and shows whether they
  agree. It takes a second or two.
- Press the chip's switches yourself. Each press is one free call to X Layer.
- A design identical to an earlier chip of the same lesson is shown as the same design.

### Build on it

- Read any wallet's passes with one free call and no key: see
  [Read a wallet's passes from your own code](#read-a-wallets-passes-from-your-own-code).
- Every lesson's tests are public (`LessonBook.rowsOf`), so a pass can be checked again by anyone,
  with or without our site.

## What Sillu uses from TapeOut

| TapeOut feature | How Sillu uses it |
|---|---|
| The processor factory, priced in BEM | Sillu's own processor, number 417, created by a contract that has no owner |
| Parts (`mint`) | The Fab buys exactly the NAND and LATCH parts each chip burns |
| Tape-out (`tapeout`) | Every lesson ends in one |
| `eval` and `step`, called from a contract | The Grader runs each chip on the lesson's stored tests, on chain |
| `eval` and `step`, as free reads | The verify page, and anyone's terminal |
| `netlist` and `circuitInfo` | A learner's earlier chips become blocks on the lesson board; the verify page draws any chip |
| One chip reused inside another | From lesson 8 a chip is built from the learner's own earlier chips. A chip that reuses anyone else's is refused |
| DeWEB (the container opener, SiteRegistry, DomainBinding) | The whole site is stored on X Layer inside the container of chip 19, the Sillu-4 computer: 586 files in 1223 transactions, 0.178 OKB in all |

The course's site lives inside the computer the course ends with. Its on-chain name is
19.2.417.tape. TapeOut's gateway reads every file from X Layer, checks it against its hash and
serves it at https://19-2-417.tapekit.org/. https://sillu.dev serves the same build from a fast
file host.

Why this needs TapeOut and would not work elsewhere: on TapeOut the chain itself can run a chip.

| Where a course keeps its results | What a stranger has to take on trust |
|---|---|
| The course's own database | That the course is honest, still online, and has not been edited |
| A certificate file or a badge | That the issuer checked anything, and that the file is real |
| A code repository | Nothing, but running it takes a toolchain and an afternoon |
| A token that says "passed" | That whoever issued the token ran the tests |
| A chip on TapeOut | Nothing. Run it. |

## How it works

The pieces. A learner's browser talks to the Fab, or to the relay on a free lesson. Everything that
decides a result is a contract.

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

One lesson, end to end, for a new learner who holds no coin.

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

What depends on what. Read an arrow as "needs".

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

The full description, with every interface, is in [ARCHITECTURE.md](ARCHITECTURE.md).

## The two-minute judge path

No wallet, no key and no coin for any step.

**1. Ask X Layer to run a chip (30 seconds).** With [Foundry](https://book.getfoundry.sh) installed:

```bash
cast call 0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4 "eval(uint256,bytes)(bytes)" 1 0x00 --rpc-url https://xlayerrpc.okx.com
```

```
0x01
```

Circuit 1 is a NOT gate, and NOT 0 is 1. Now ask who made circuit 19, the computer, and give it one
instruction, `LDI 1` (packed as `0x09`), from a cleared memory:

```bash
cast call 0xA31268555BF9da44d6efe5F812a2B4A21C48eD9D "passedBy(uint256)(address)" 19 --rpc-url https://xlayerrpc.okx.com
cast call 0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4 "step(uint256,bytes,bytes)(bytes,bytes)" 19 0x 0x09 --rpc-url https://xlayerrpc.okx.com
```

```
0x7ba9f0169b73fB1766e100E16e5Ed37a925f5f01
0x1100
0x1100
```

The first line is the wallet that made the chip. The other two are the computer's new memory and its
outputs: program counter 1, accumulator 1, carry 0.

**2. Check a wallet's chips on the verify page (one minute).** Open https://sillu.dev/verify/, or the
same page read from X Layer at https://19-2-417.tapekit.org/verify/.

1. Press "No address at hand? Use Sillu's own".
2. Expect 16 chips, "X Layer nodes that agree" at 2 / 2, and "Time to the first proven chip" at a second or
   two.
3. Pick the Sillu-4 computer and press "Beat" three times. Each beat is one free call to X Layer, and
   the lamps show its program counter going 1, 2, 3.

**3. Build the first chip (30 seconds).** Open https://sillu.dev/lessons/1/, press "Skip to the
board", and wire one NAND into a NOT gate with the guide. The lesson's tests run in your browser and
pass. Press "Sign in free to make your chip" and sign in with an email or Google: lesson 1 is free, so the
learner pays nothing while X Layer makes the chip and records the pass.

## Quick start

The site needs Node 24 or newer. It reads X Layer mainnet and needs no configuration.

```bash
git clone --recurse-submodules https://github.com/ramakrishnanhulk20/sillu
cd sillu/packages/web
npm install
npm run dev
```

Open `http://localhost:3100`. To build the same static files that get published, run `npm run build`;
they land in `packages/web/out`.

The contracts need [Foundry](https://book.getfoundry.sh). The tests run against a fork of X Layer
mainnet, so they exercise TapeOut's real contracts:

```bash
cd packages/contracts
forge test --fork-url https://xlayerrpc.okx.com
```

The relay for the free lessons is a Cloudflare Worker:

```bash
cd packages/relay
npm install
npm test
```

To deploy your own copy of any of it, each package has a `.env.example` that says where every value
comes from. The site and the tests need none.

## Read a wallet's passes from your own code

A hiring page, a class dashboard or a role bot can check what someone has built without asking Sillu
anything. This is the whole of it, with [viem](https://viem.sh):

```ts
import { createPublicClient, http, parseAbi } from "viem";

const client = createPublicClient({ transport: http("https://xlayerrpc.okx.com") });

const GRADER = "0xA31268555BF9da44d6efe5F812a2B4A21C48eD9D";
const CIRCUITS = "0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4";

const abi = parseAbi([
  "struct Pass { uint256 lessonId; uint256 circuitId; uint64 seedBlock; uint32 testsRun; uint32 gates; uint256 sameDesignAs; }",
  "function passesOf(address learner) view returns (Pass[])",
  "function eval(uint256 circuitId, bytes inputs) view returns (bytes outputs)",
]);

// 1. Every lesson a wallet has passed.
const wallet = "0x7ba9f0169b73fB1766e100E16e5Ed37a925f5f01";
const passes = await client.readContract({ address: GRADER, abi, functionName: "passesOf", args: [wallet] });
for (const pass of passes) {
  console.log(`lesson ${pass.lessonId}: chip ${pass.circuitId}, ${pass.gates} gates, same design as ${pass.sameDesignAs}`);
}

// 2. Run one of those chips yourself. Chip 7 is an XOR gate: inputs A = 1, B = 0, packed low bit first.
const out = await client.readContract({ address: CIRCUITS, abi, functionName: "eval", args: [7n, "0x01"] });
console.log(`XOR(1, 0) = ${out}`);
```

For that wallet it prints 16 lines, ending with `lesson 16: chip 19, 168 gates, same design as 0`,
and then `XOR(1, 0) = 0x01`.

## Contract reference

The functions most readers need. Every function, struct and event is in
[ARCHITECTURE.md](ARCHITECTURE.md#5-interfaces).

### Fab

| Function | Who may call | What it does |
|---|---|---|
| `tapeOut(lessonId, netlist, nIn, nOut)` payable | Anyone | The paid path. Buys the parts, tapes out, records the caller as the maker, hands them the chip and sends it to the Grader. |
| `tapeOutSponsored(design, signature, netlist)` | The relay | The free path. The learner signs the design (EIP-712); the relay submits it and pays the gas. |
| `priceOf(lessonId)`, `isFree(lessonId)`, `freeTriesLeft(learner, lessonId)` | Anyone, free | What a lesson costs and whether a learner can still take it free. |
| `makerOf(circuitId)`, `lessonOf(circuitId)` | Anyone, free | Who made a chip and for which lesson. Written once. |
| `setPrice`, `setFree`, `setDailyFreeCap`, `setRelay`, `setMaxBemPerChip`, `pause`, `withdrawIncome`, `withdrawFloat` | The operator | Settings and withdrawals. Money leaves only to one address fixed at deploy. |

### Grader

| Function | Who may call | What it does |
|---|---|---|
| `grade(circuitId)` | Anyone | Runs as many of the chip's tests as the gas allows and stores its place. |
| `statusOf(circuitId)` | Anyone, free | Waiting, Running, Passed, Failed or Expired, with tests done and tests in all. |
| `passedBy(circuitId)` | Anyone, free | The wallet that passed with this chip, or zero. |
| `passesOf(learner)`, `passOf(learner, lessonId)` | Anyone, free | A wallet's passes. |
| `sameDesignAs(circuitId)` | Anyone, free | An earlier chip of the same lesson with the same design, or zero. |
| `recordOf(lessonId)` | Anyone, free | The smallest chip that passed the lesson, and who holds it. |

### LessonBook

| Function | Who may call | What it does |
|---|---|---|
| `addLesson(name, spec, tests, required)`, `retire(lessonId)` | The operator | A lesson can be added and retired. It can never be edited. |
| `lesson(lessonId)`, `nameOf`, `requiredLessons` | Anyone, free | A lesson's pins, limits and the lessons it needs first. |
| `rowsOf(lessonId)`, `expected(lessonId, run, beat)` | Anyone, free | The tests themselves. |

### Credential and SilluTreasury

| Function | Who may call | What it does |
|---|---|---|
| `Credential.issue(learner, lessonId, circuitId)` | The Grader | The only way a credential comes to exist. Nothing revokes one. |
| `Credential.tokenOf(learner, lessonId)`, `tokenURI(tokenId)` | Anyone, free | The token, and its picture and data, built on chain. |
| `Credential.locked(tokenId)` | Anyone, free | Always true. |
| `SilluTreasury.withdrawIncome()` | Anyone | Sends the processor's part income to the one fixed payout address. |

### Events

| Event | Emitted when |
|---|---|
| `Fab.ChipTapedOut(maker, lessonId, circuitId, sponsored, nandParts, latchParts)` | A chip is made |
| `Grader.Submitted(circuitId, learner, lessonId, sameDesignAs)` | A chip reaches the Grader |
| `Grader.Graded(circuitId, learner, lessonId, status, testsRun, failedRun, failedBeat)` | A chip passes, fails or expires |
| `Grader.RecordSet(lessonId, circuitId, holder, gates)` | A chip takes a lesson's record |

### The relay

| Endpoint | What it does |
|---|---|
| `POST /v1/free-tape-out` | Takes a signed design and the sign-in tokens, checks them, and sends one transaction. Answers the transaction hash and the circuit id, or a fixed error code. |
| `GET /v1/health` | 200 when the chain and its own counters answer. |

## Tests

Run on 24 November 2026. The contract tests ran against a fork of X Layer mainnet at block
76,756,137 with Foundry 1.8.7.

```
$ forge test --fork-url https://xlayerrpc.okx.com
Ran 28 test suites in 207.13s (2831.60s CPU time): 314 tests passed, 0 failed, 1 skipped (315 total tests)
```

The one skipped test covers what the course revision refuses to do. It needs a chain from before
23 November and skips itself now that the revision is live. Among the 28 suites are 76 attack
tests in six groups (credentials, denial, the free path, money, the netlist reader, the wiring
between contracts) and 36 memory chips each broken in one named way.

```
$ npm test                                    (packages/relay)
 Test Files  13 passed (13)
      Tests  150 passed | 9 skipped (159)
```

The 9 skipped tests attack the relay end to end and need a local fork node, which
`scripts/fork-e2e.sh` starts.

The site carries its own checks against X Layer mainnet. They read only and cost nothing.

```
$ npm run check:sim                           (packages/web)
7290 rows in 21 lessons: 0 wrong

$ npm run check:verify
all verify checks pass (chips 4 to 19)
```

`check:sim` holds the simulator in the browser against every stored test of every lesson. `check:verify`
has X Layer run every stored test of the 16 reference chips, 3,194 beats, on two public endpoints,
then makes sure a wrong chip, a changed answer, a dead endpoint and an empty wallet are each
reported as what they are. `check:docs` holds this README and the docs pages against the deployment
record and the chain.

## What it costs

- **Checking a chip costs nothing.** Running a chip as a read is free, for anyone, for as long as
  X Layer runs.
- **TapeOut's fees for one chip are flat, whatever its size:** 0.0013 OKB to tape out and 0.01 BEM
  per purchase of parts. The 16 chips of the course cost 0.0208 OKB and 0.18 BEM in fees.
- **Gas is small beside the fees.** The first lesson's reference chip was made and graded in one
  transaction of 777,522 gas. The whole course, measured on a fork, is about 89M gas, which is
  0.0018 OKB at X Layer's 0.02 gwei.
- **The computer is the dearest thing to grade.** X Layer steps it through three programs of 16
  instructions: 35.3M gas, about 0.0007 OKB at that price.
- **Running a chip from a contract** costs about 2,350 gas per gate, plus about 43,000 for each
  reused chip inside on a first run.

Measured numbers for every lesson are in [ARCHITECTURE.md](ARCHITECTURE.md#9-the-course-measured).

## Project structure

```
sillu/
├── ARCHITECTURE.md              how it works, every interface, every measured number
├── docs/security/threat-model.md
└── packages/
    ├── contracts/               Foundry project
    │   ├── src/                 SilluTreasury, LessonBook, Fab, Grader, Credential, NetlistReader
    │   ├── script/              deploy, seed, hand-over and revision; the lessons and reference chips
    │   ├── test/                unit, fuzz, invariant, attack and audit tests on a fork of X Layer
    │   └── deployments/         every mainnet address and transaction
    ├── relay/                   Cloudflare Worker that sends the free lessons' transactions
    └── web/                     the site: lessons, course page, verify page, docs
        ├── content/docs/        the docs pages
        ├── scripts/             checks that hold the site against X Layer
        └── src/
```

## Tech stack

| Layer | What |
|---|---|
| Chain | X Layer mainnet, chain 196 |
| Sponsor tech | TapeOut circuits: processor factory, parts, tape-out, `eval`, `step`, reuse |
| Contracts | Solidity 0.8.38, Foundry 1.8.7, OpenZeppelin Contracts 5.7.0 |
| Site | Next.js 16.4.6 as a static export, React 19.3.1, TypeScript 7.0.2, Tailwind CSS 4.3.5, viem 2.58.4 |
| Docs | Fumadocs 16.18.4 inside the same site, diagrams drawn at build time by pele 1.13.0 |
| Sign-in | Privy 3.51.4: Google, email or a wallet |
| Relay | Cloudflare Workers and Durable Objects, wrangler 4.162.0, jose 6.2.17, vitest 5.1.0 |

## Security

- The design was written against a threat model before any contract code. It gives a rule for every
  contract function and maps each to the code that enforces it and the test that shows it:
  [docs/security/threat-model.md](docs/security/threat-model.md).
- No contract is upgradeable. Nobody, the team included, can change a result, a credential, who made
  a chip, or any contract's code. One operator wallet can add and retire lessons, set prices and the
  free-lesson limits, pause the Fab, and withdraw to one address fixed at deploy.
- A review by a reader who had seen none of the build found one way to earn a credential without the
  work: a chip with no memory passed the memory lesson by replaying its one stored run. The five
  lessons it touched were replaced on 23 November 2026.
- **No outside auditor has looked at these contracts.** Every check so far was commissioned and run
  by the team that built Sillu. The contracts hold small amounts.
- What a credential does not prove: who drew the design, or that a chip in a wide lesson is right on
  every possible input. Both limits are set out in
  [ARCHITECTURE.md](ARCHITECTURE.md#8-what-sillu-proves-and-what-it-does-not).
- Sillu depends on TapeOut's contracts, which are TapeOut's to change. Tests that run against X Layer
  pin how they behave and fail first if anything moves.

## Licence

[MIT](LICENSE).

## Acknowledgments

- [TapeOut](https://tapeout.net), for making a circuit something a chain can run. Sillu is built on
  its processors, its parts, its tape-out and its `eval` and `step`.
- [X Layer](https://web3.okx.com/xlayer), for one-second blocks, free reads, and the on-chain history
  of block hashes that the sampled tests are drawn from.
- The order of the lessons follows the long tradition of building a computer up from NAND gates, best
  known from the Nand to Tetris course.
- Built with Foundry, OpenZeppelin Contracts, viem, Next.js, Fumadocs, pele, Privy and Cloudflare
  Workers.
