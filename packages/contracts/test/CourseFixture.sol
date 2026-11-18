// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {SilluFixture} from "./SilluFixture.sol";
import {CourseDeployer} from "../script/CourseDeployer.sol";
import {Course} from "../script/course/Course.sol";
import {Netlist} from "../script/course/Netlist.sol";
import {CourseOrder} from "./CourseOrder.sol";
import {SilluTreasury} from "../src/SilluTreasury.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {Credential} from "../src/Credential.sol";
import {Grader} from "../src/Grader.sol";
import {Fab} from "../src/Fab.sol";
import {ICircuits, ITransistors} from "../src/interfaces/ITapeOut.sol";

/// Shared setup for the course suites: a Sillu processor on a fork of X Layer, the four course
/// contracts wired to it, floats funded, and helpers to add lessons and make chips the way a
/// learner would.
abstract contract CourseFixture is SilluFixture, CourseDeployer {
    uint256 internal constant FREE_TRIES = 3;
    uint256 internal constant PRICE = 0.003 ether;
    uint256 internal constant BEM_CEILING = 5_000_000;
    uint64 internal constant DAILY_CAP = 50;
    bytes32 internal constant SEED_HASH = keccak256("a block hash nobody could know at tape-out");

    address internal operator = makeAddr("operator");
    address internal payout = makeAddr("payout");
    address internal relay = makeAddr("relay");
    address internal stranger = makeAddr("stranger");

    ICircuits internal circuits;
    ITransistors internal parts;
    LessonBook internal book;
    Credential internal credential;
    Grader internal grader;
    Fab internal fab;
    uint256 internal tapeoutFee;

    function _setUpCourse() internal {
        _fork();
        SilluTreasury treasury = _deployTreasury(payout);
        circuits = treasury.circuits();
        parts = treasury.transistors();
        tapeoutFee = circuits.TAPEOUT_FEE();

        Deployed memory d = _deployCourse(address(this), circuits, payout, operator, FREE_TRIES);
        book = d.book;
        credential = d.credential;
        grader = d.grader;
        fab = d.fab;

        vm.startPrank(operator);
        fab.setMaxBemPerChip(BEM_CEILING);
        fab.setRelay(relay);
        fab.setDailyFreeCap(DAILY_CAP);
        vm.stopPrank();

        deal(address(bem), address(fab), 100e8);
        vm.deal(address(this), 100 ether);
        fab.fundOkbFloat{value: 1 ether}();
    }

    /// Adds lessons 1 to `upTo` from the course data, each on sale at PRICE, the first three free.
    function _addLessons(uint256 upTo) internal {
        for (uint256 k = book.lessonCount() + 1; k <= upTo; ++k) {
            (LessonBook.Lesson memory l, bytes memory tests) = Course.lesson(k);
            vm.startPrank(operator);
            book.addLesson(Course.name(k), l, tests, Course.requiredLessons(k));
            fab.setPrice(k, PRICE);
            if (k <= 3) fab.setFree(k, true);
            vm.stopPrank();
        }
    }

    /// Adds one course lesson's data as a new lesson that requires nothing, so a suite can reach
    /// it without passing the lessons before it.
    function _addStandalone(uint256 courseLesson) internal returns (uint256 lessonId) {
        (LessonBook.Lesson memory l, bytes memory tests) = Course.lesson(courseLesson);
        vm.startPrank(operator);
        lessonId = book.addLesson(Course.name(courseLesson), l, tests, new uint256[](0));
        fab.setPrice(lessonId, PRICE);
        vm.stopPrank();
    }

    /// What the learner signs for their next free chip of a lesson, and their signature over it. The
    /// nonce is the learner's count of free tries used for that lesson, the only one the Fab takes.
    function _sign(uint256 learnerKey, uint256 lessonId, Netlist.Chip memory chip)
        internal
        view
        returns (Fab.Design memory, bytes memory)
    {
        return _sign(learnerKey, lessonId, chip, fab.freeTriesUsed(vm.addr(learnerKey), lessonId));
    }

    /// The same with a nonce of the test's choosing, for signatures that are meant to be stale.
    function _sign(uint256 learnerKey, uint256 lessonId, Netlist.Chip memory chip, uint256 nonce)
        internal
        view
        returns (Fab.Design memory design, bytes memory signature)
    {
        design = Fab.Design({
            learner: vm.addr(learnerKey),
            lessonId: lessonId,
            netlistHash: keccak256(chip.nl),
            nIn: chip.nIn,
            nOut: _nOut(lessonId),
            nonce: nonce,
            deadline: block.timestamp + 1 hours
        });
        signature = _signature(learnerKey, design);
    }

    function _signature(uint256 key, Fab.Design memory design) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, fab.designDigest(design));
        return abi.encodePacked(r, s, v);
    }

    /// A free tape-out, as the relay would send it for a learner who signed for their next try.
    function _sponsor(uint256 learnerKey, uint256 lessonId, Netlist.Chip memory chip)
        internal
        returns (uint256 circuitId)
    {
        (Fab.Design memory design, bytes memory signature) = _sign(learnerKey, lessonId, chip);
        vm.prank(relay);
        circuitId = fab.tapeOutSponsored(design, signature, chip.nl);
    }

    function _nOut(uint256 lessonId) internal view returns (uint32) {
        return book.lesson(lessonId).nOut;
    }

    /// A paid tape-out, as a learner's wallet would send it.
    function _pay(address learner, uint256 lessonId, Netlist.Chip memory chip) internal returns (uint256 circuitId) {
        uint32 nOut = _nOut(lessonId);
        vm.deal(learner, learner.balance + PRICE);
        vm.prank(learner);
        circuitId = fab.tapeOut{value: PRICE}(lessonId, chip.nl, chip.nIn, nOut);
    }

    /// Moves past a sampled chip's seed block, gives that block a hash, and grades to the end.
    function _gradeSampled(uint256 circuitId) internal returns (Grader.Status) {
        _reachSeed(circuitId, SEED_HASH);
        return grader.grade(circuitId);
    }

    function _reachSeed(uint256 circuitId, bytes32 blockHash) internal {
        uint256 seedBlock = grader.chip(circuitId).seedBlock;
        vm.roll(seedBlock + 1);
        vm.setBlockhash(seedBlock, blockHash);
    }

    /// Passes course lessons 1 to `upTo` for `learner` with the reference chips, through the paid door,
    /// at whatever ids they live under (CourseOrder). ids[k] is the chip that passed course lesson k.
    function _passCourse(address learner, uint256 upTo) internal returns (uint256[17] memory ids) {
        uint256[17] memory lessons = CourseOrder.lessonIds(book);
        for (uint256 k = 1; k <= upTo; ++k) {
            ids[k] = _passLesson(learner, k, ids, lessons[k]);
        }
    }

    /// Passes course lesson `courseLesson` wherever it lives.
    function _passLesson(address learner, uint256 courseLesson, uint256[17] memory ids) internal returns (uint256) {
        return _passLesson(learner, courseLesson, ids, CourseOrder.lessonIds(book)[courseLesson]);
    }

    function _passLesson(address learner, uint256 courseLesson, uint256[17] memory ids, uint256 lessonId)
        internal
        returns (uint256 id)
    {
        id = _pay(learner, lessonId, Course.referenceChip(courseLesson, address(circuits), ids));
        (Grader.Status status,,) = grader.statusOf(id);
        if (status == Grader.Status.Waiting) status = _gradeSampled(id);
        assertEq(uint8(status), uint8(Grader.Status.Passed), "reference chip did not pass its lesson");
    }

    function _status(uint256 circuitId) internal view returns (Grader.Status status) {
        (status,,) = grader.statusOf(circuitId);
    }
}
