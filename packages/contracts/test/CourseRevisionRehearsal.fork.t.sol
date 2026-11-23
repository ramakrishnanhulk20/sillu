// Not covered here: the revision contract's refusals (test/CourseRevision.fork.t.sol), chips built to cheat the new lessons (test/audit/ReplayChip.audit.t.sol), the free path (no new lesson is free), and what X Layer charges on top of execution. Gas figures here are execution inside the test; the base cost and calldata of the real transactions show in the anvil rehearsal of script/ReviseCourse.s.sol.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {AttackFixture} from "./attack/AttackFixture.t.sol";
import {CourseRevision} from "../src/CourseRevision.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Grader} from "../src/Grader.sol";
import {Fab} from "../src/Fab.sol";
import {Course} from "../script/course/Course.sol";
import {Netlist} from "../script/course/Netlist.sol";
import {CourseOrder} from "./CourseOrder.sol";

/// The course revision rehearsed on a fork of X Layer as the operator wallet would sign it: the
/// revision deployed, the wallet's two offers, the run sent by a stranger, the wallet's two accepts.
/// Every test reads the course as it stands afterwards. Once the revision is live on chain, setUp
/// rehearses nothing and the same tests read the live course.
contract CourseRevisionRehearsalForkTest is AttackFixture {
    using Netlist for Netlist.Chip;

    struct Gas {
        uint256 deploy;
        uint256 offers;
        uint256 run;
        uint256 accepts;
    }

    uint256 internal constant SEEDS_PER_LESSON = 8;

    uint256[5] internal ids;
    bool internal rehearsed;
    Gas internal gas;
    address internal learner = makeAddr("learner");

    function setUp() public {
        _enterFork();
        _fundFloats();
        if (!book.lesson(Course.MEMORY_BIT).retired) {
            rehearsed = true;
            bytes32[5] memory commitments = Course.revisionCommitments();
            uint256[5] memory prices = Course.revisionPrices();
            uint256 g = gasleft();
            CourseRevision revision =
                new CourseRevision(book, fab, operator, commitments, prices, Course.REVISION_MAX_BEM_PER_CHIP);
            gas.deploy = g - gasleft();
            g = gasleft();
            _offer(address(revision));
            gas.offers = g - gasleft();
            CourseRevision.Replacement[5] memory replacements = Course.revisionReplacements();
            vm.prank(stranger);
            g = gasleft();
            revision.revise(replacements);
            gas.run = g - gasleft();
            g = gasleft();
            _acceptBack();
            gas.accepts = g - gasleft();
        }
        ids = _reviseLiveCourse();
    }

    function test_AfterTheRevision_ControlIsBackWithTheOperator() public view {
        assertEq(book.owner(), PAYOUT, "LessonBook owner");
        assertEq(fab.owner(), PAYOUT, "Fab owner");
        assertEq(book.pendingOwner(), address(0), "nothing pending on the LessonBook");
        assertEq(fab.pendingOwner(), address(0), "nothing pending on the Fab");
    }

    function test_AfterTheRevision_OldLessonsRefuseATapeOut() public {
        for (uint256 k = Course.MEMORY_BIT; k <= Course.SILLU4; ++k) {
            LessonBook.Lesson memory l = book.lesson(k);
            bytes memory reason = _payRefused(learner, k, _allZeros(l.nIn, l.nOut));
            assertEq(reason, abi.encodeWithSelector(Fab.LessonRetired.selector, k), "an old lesson took a chip");

            // Retiring changed nothing else about the lesson (G13).
            (LessonBook.Lesson memory live, bytes memory tests) = Course.lesson(k);
            live.retired = true;
            assertEq(abi.encode(l), abi.encode(live), "old lesson's spec");
            assertEq(book.rowsOf(k), tests, "old lesson's tests");
        }
    }

    function test_AfterTheRevision_NewLessonsReadBackAsCommitted() public view {
        uint256 previous = 11;
        for (uint256 i = 0; i < 5; ++i) {
            uint256 k = Course.MEMORY_BIT + i;
            uint256 id = ids[i];
            (LessonBook.Lesson memory want, bytes memory tests) = Course.revisedLesson(k);
            LessonBook.Lesson memory got = book.lesson(id);
            assertEq(abi.encode(got), abi.encode(want), string.concat("spec of the new ", Course.name(k)));
            assertEq(book.rowsOf(id), tests, "tests");
            assertEq(book.nameOf(id), Course.name(k), "same name");
            assertEq(
                keccak256(abi.encode(book.nameOf(id), got, book.rowsOf(id))),
                Course.revisionCommitment(k),
                "reads back as committed"
            );
            uint256[] memory required = book.requiredLessons(id);
            assertEq(required.length, 1, "one required lesson");
            assertEq(required[0], previous, "requires the lesson before it");
            assertEq(fab.priceOf(id), 0.004 ether, "priced 0.004 OKB");
            assertFalse(got.retired, "live");
            previous = id;
        }
        assertEq(fab.maxBemPerChip(), 2_100_000, "BEM ceiling");

        // The new memory bit, register and counter: sampled like Sillu-4, run 0 the live hand-made run,
        // and two runs picked by block hash on top of the ones always checked.
        for (uint256 i = 0; i < 3; ++i) {
            LessonBook.Lesson memory l = book.lesson(ids[i]);
            uint256 always = Course.fixedRuns(Course.MEMORY_BIT + i);
            assertTrue(l.stateful, "stateful");
            assertEq(l.runs, 32, "32 runs");
            assertEq(l.fixedTests, always, "runs always checked");
            assertEq(l.tests, always + 2, "two more picked by block hash");
            bytes memory handMade = book.rowsOf(Course.MEMORY_BIT + i);
            bytes memory rows = book.rowsOf(ids[i]);
            for (uint256 b = 0; b < handMade.length; ++b) {
                assertEq(rows[b], handMade[b], "run 0 is the hand-made run");
            }
        }
        assertEq(book.lesson(ids[0]).fixedTests, 1, "the memory bit always checks one run");
        assertEq(book.lesson(ids[1]).fixedTests, 1, "the register always checks one run");
        assertEq(book.lesson(ids[2]).fixedTests, 2, "the counter always checks two runs");

        // The three tables, hashed. A second generator, written apart from Course.sol and not in
        // Solidity, gives the same three from the same seed phrase.
        assertEq(
            keccak256(book.rowsOf(ids[0])),
            0xd97c4123fb2635f334521a75a807e383bd1bdad7e32afa5607caba4bbd271bc8,
            "memory bit table"
        );
        assertEq(
            keccak256(book.rowsOf(ids[1])),
            0x58bf535a2c1b7139a44801573603d5dee974ab02419010d933907741d80a5c7e,
            "register table"
        );
        assertEq(
            keccak256(book.rowsOf(ids[2])),
            0xbb6c8c7b1bfb67f9ffc503666af76278c8a5a686e5b6eae37acff352b0aad75d,
            "counter table"
        );
    }

    /// The counter's stored runs, read from the LessonBook. Run 0 counts from fifteen around to
    /// zero. Run 1 resets from fourteen and from one. At least ten of the 30 drawn runs reset from
    /// eight or more, which a fair coin on the reset pin never reached.
    function test_Counter_StoredRunsWrapAndResetFromHighCounts() public view {
        LessonBook.Lesson memory l = book.lesson(ids[2]);
        bytes memory rows = book.rowsOf(ids[2]);

        bool wrapped;
        for (uint256 beat = 1; beat < l.beats; ++beat) {
            bool fromFifteen = uint8(rows[2 * beat - 1]) == 15;
            if (fromFifteen && uint8(rows[2 * beat]) == 0 && uint8(rows[2 * beat + 1]) == 0) wrapped = true;
        }
        assertTrue(wrapped, "run 0 counts from fifteen around to zero");

        bool fromFourteen;
        bool fromOne;
        uint256 drawnFromHigh;
        for (uint256 run = 1; run < l.runs; ++run) {
            bool fromHigh;
            for (uint256 beat = 1; beat < l.beats; ++beat) {
                uint256 row = 2 * (run * l.beats + beat);
                if (uint8(rows[row]) != 1) continue;
                uint8 held = uint8(rows[row - 1]);
                assertEq(uint8(rows[row + 1]), 0, "a reset answers zero");
                if (run == 1 && held == 14) fromFourteen = true;
                if (run == 1 && held == 1) fromOne = true;
                if (run > 1 && held >= 8) fromHigh = true;
            }
            if (fromHigh) ++drawnFromHigh;
        }
        assertTrue(fromFourteen && fromOne, "run 1 resets from fourteen and from one");
        assertGe(drawnFromHigh, 10, "drawn runs that reset from eight or more");
        console.log("counter: drawn runs that reset from eight or more:", drawnFromHigh);
    }

    /// A counter whose top bit keeps counting through a reset. It is right on run 0, which resets
    /// only from one and from zero, and on most runs a fair coin would draw, so one hand-made run
    /// passed it. Run 1 is always checked and it is wrong there: it fails under every block hash.
    function test_Counter_AResetThatMissesTheTopBitNeverPasses() public {
        uint256[17] memory chips = _passCourse(learner, Course.REGISTER4);
        Netlist.Chip memory broken = _counterWhoseTopBitIgnoresReset(address(circuits), chips[Course.INCREMENTER]);
        for (uint256 s = 0; s < 16; ++s) {
            uint256 id = _pay(learner, ids[2], broken);
            _reachSeed(id, keccak256(abi.encode("broken counter", s)));
            assertEq(uint8(grader.grade(id)), uint8(Grader.Status.Failed), "a counter that misses a reset bit passed");
            assertEq(grader.chip(id).testsDone, 2, "right on run 0, wrong on run 1");
        }
        assertEq(grader.passOf(learner, ids[2]), 0, "no pass recorded");
    }

    /// The reference counter with one change: bit 3 takes the incrementer's output whether or not
    /// reset is held. Same parts and gates as the reference.
    function _counterWhoseTopBitIgnoresReset(address cpu, uint256 incrementerId)
        internal
        pure
        returns (Netlist.Chip memory c)
    {
        c = Netlist.start(1);
        uint24[] memory q = new uint24[](4);
        uint256[4] memory pos;
        for (uint256 i = 0; i < 4; ++i) {
            (q[i], pos[i]) = c.latch();
        }
        uint24 plusOne = c.ref(cpu, incrementerId, q, 4);
        uint24 run = c.inv(c.pin(0));
        uint24[4] memory low;
        for (uint256 i = 0; i < 4; ++i) {
            low[i] = i == 3 ? c.inv(plusOne + 3) : c.nand(plusOne + uint24(i), run);
        }
        for (uint256 i = 0; i < 4; ++i) {
            c.drive(pos[i], c.inv(low[i]));
        }
    }

    function test_AfterTheRevision_ALearnerPassesTheNewLessonsInOrder() public {
        uint256[17] memory chips = _passCourse(learner, 11);
        for (uint256 i = 0; i < 5; ++i) {
            uint256 k = Course.MEMORY_BIT + i;
            if (i < 4) {
                LessonBook.Lesson memory next = book.lesson(ids[i + 1]);
                bytes memory reason = _payRefused(learner, ids[i + 1], _allZeros(next.nIn, next.nOut));
                assertEq(
                    reason,
                    abi.encodeWithSelector(Grader.MissingRequiredLesson.selector, ids[i]),
                    "the next lesson opened before this one was passed"
                );
            }
            uint256 id = _pay(learner, ids[i], Course.referenceChip(k, address(circuits), chips));
            assertEq(uint8(_status(id)), uint8(Grader.Status.Waiting), "graded after the seed block");
            _reachSeed(id, keccak256(abi.encode("rehearsal seed", i)));
            assertEq(uint8(grader.grade(id)), uint8(Grader.Status.Passed), string.concat(Course.name(k), " passed"));
            assertEq(grader.passOf(learner, ids[i]), id, "pass recorded");
            assertEq(credential.ownerOf(credential.tokenOf(learner, ids[i])), learner, "credential issued");
            chips[k] = id;
        }
    }

    /// The suites' own way through the course, once the revision is live: _passCourse finds lessons
    /// 12 to 16 at their new ids by following the chain of requirements, and passes all 16.
    function test_AfterTheRevision_TheFixturePassesTheWholeCourseAtTheNewIds() public {
        uint256[17] memory lessons = CourseOrder.lessonIds(book);
        for (uint256 k = 1; k < Course.REVISED_FIRST; ++k) {
            assertEq(lessons[k], k, "lessons 1 to 11 keep their ids");
        }
        for (uint256 i = 0; i < 5; ++i) {
            assertEq(lessons[Course.REVISED_FIRST + i], ids[i], "lessons 12 to 16 found at their new ids");
        }

        uint256[17] memory chips = _passCourse(learner, Course.LESSONS);
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            assertEq(grader.passOf(learner, lessons[k]), chips[k], "passed at the id the course now uses");
        }
        assertEq(credential.balanceOf(learner), Course.LESSONS, "16 credentials");
    }

    /// L1 beyond the three runs one grading checks: each reference chip of the new memory bit,
    /// register and counter, taped out on the real processor, gives the stored answer on every row
    /// of all 32 runs.
    function test_L1_ReferenceChipsAnswerEveryStoredRun() public {
        uint256[17] memory chips = _passCourse(learner, 11);
        for (uint256 i = 0; i < 3; ++i) {
            uint256 k = Course.MEMORY_BIT + i;
            uint256 chip = _pay(learner, ids[i], Course.referenceChip(k, address(circuits), chips));
            _reachSeed(chip, SEED_HASH);
            assertEq(uint8(grader.grade(chip)), uint8(Grader.Status.Passed), "reference chip passed");
            chips[k] = chip;

            LessonBook.Lesson memory l = book.lesson(ids[i]);
            bytes memory table = book.rowsOf(ids[i]);
            uint8 mask = uint8((uint256(1) << l.nOut) - 1);
            for (uint256 run = 0; run < l.runs; ++run) {
                bytes memory state = "";
                bytes memory out;
                for (uint256 beat = 0; beat < l.beats; ++beat) {
                    uint256 row = 2 * (run * l.beats + beat);
                    (state, out) = circuits.step(chip, state, abi.encodePacked(table[row]));
                    assertEq(uint8(out[0]) & mask, uint8(table[row + 1]), "a stored answer the reference chip does not give");
                }
            }
        }
    }

    /// DONE MEANS 5: the run's gas, and each new lesson's dearest grade over several block hashes, with
    /// the reference chips. gasToFinish is the Grader's own bound, every beat at its full allowance.
    function test_PrintGas() public {
        console.log("");
        console.log("COURSE REVISION GAS, on a fork of X Layer (execution only)");
        if (rehearsed) {
            console.log("  deploy CourseRevision            ", gas.deploy);
            console.log("  operator's two offers, together  ", gas.offers);
            console.log("  the run (revise)                 ", gas.run);
            console.log("  operator's two accepts, together ", gas.accepts);
        } else {
            console.log("  the revision is live on chain: its gas is in its own transactions");
        }
        console.log("");
        console.log("  new lesson, reference chip: tape-out gas | grade gas, least and most of 8 block hashes | gasToFinish bound");

        uint256[17] memory chips = _passCourse(learner, 11);
        for (uint256 i = 0; i < 5; ++i) {
            Measured memory m = _measure(i, chips);
            console.log(
                string.concat(
                    "  ",
                    Course.name(Course.MEMORY_BIT + i),
                    " (lesson ",
                    vm.toString(ids[i]),
                    "): ",
                    vm.toString(m.tapeMost),
                    " | ",
                    vm.toString(m.gradeLeast),
                    " to ",
                    vm.toString(m.gradeMost),
                    " | ",
                    vm.toString(m.bound)
                )
            );
        }
    }

    struct Measured {
        uint256 tapeMost;
        uint256 gradeLeast;
        uint256 gradeMost;
        uint256 bound;
    }

    /// Tapes out new lesson `i`'s reference chip once per block hash and grades each. The first of
    /// them is the learner's pass, which the next lesson's reference chip reuses.
    function _measure(uint256 i, uint256[17] memory chips) internal returns (Measured memory m) {
        uint256 k = Course.MEMORY_BIT + i;
        Netlist.Chip memory c = Course.referenceChip(k, address(circuits), chips);
        m.gradeLeast = type(uint256).max;
        for (uint256 s = 0; s < SEEDS_PER_LESSON; ++s) {
            (uint256 id, uint256 used) = _tapeOutMeasured(ids[i], c);
            if (used > m.tapeMost) m.tapeMost = used;
            if (s == 0) {
                m.bound = grader.gasToFinish(id);
                chips[k] = id;
            }
            _reachSeed(id, keccak256(abi.encode("gas seed", i, s)));
            used = gasleft();
            assertEq(uint8(grader.grade(id)), uint8(Grader.Status.Passed), "reference chip passed");
            used -= gasleft();
            if (used < m.gradeLeast) m.gradeLeast = used;
            if (used > m.gradeMost) m.gradeMost = used;
        }
    }

    function _tapeOutMeasured(uint256 lessonId, Netlist.Chip memory c) internal returns (uint256 id, uint256 used) {
        uint256 price = fab.priceOf(lessonId);
        uint32 nOut = book.lesson(lessonId).nOut;
        vm.deal(learner, learner.balance + price);
        vm.prank(learner);
        used = gasleft();
        id = fab.tapeOut{value: price}(lessonId, c.nl, c.nIn, nOut);
        used -= gasleft();
    }
}
