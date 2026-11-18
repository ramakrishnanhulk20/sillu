// Shared setup for the attack suites in this folder. Every suite here runs against the contracts that are live on X Layer mainnet, read into an in-memory fork: nothing in a forge test can send a transaction to a real chain. The fixture refuses to run unless the fork's chain id is 196 and every Sillu address it will touch is the one written in deployments/xlayer-mainnet.json. Not covered here: anything off chain (packages/relay/test/attack), and TapeOut's own contracts, which are called only as the Sillu contracts call them.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SilluTreasury} from "../../src/SilluTreasury.sol";
import {LessonBook} from "../../src/LessonBook.sol";
import {Credential} from "../../src/Credential.sol";
import {Grader} from "../../src/Grader.sol";
import {Fab} from "../../src/Fab.sol";
import {CourseRevision} from "../../src/CourseRevision.sol";
import {ICircuitFactory, ICircuits, ITransistors} from "../../src/interfaces/ITapeOut.sol";
import {Course} from "../../script/course/Course.sol";
import {Netlist} from "../../script/course/Netlist.sol";
import {CourseOrder} from "../CourseOrder.sol";

abstract contract AttackFixture is Test {
    uint256 internal constant XLAYER_MAINNET = 196;
    address internal constant HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;
    bytes32 internal constant SEED_HASH = keccak256("a block hash nobody could know at tape-out");

    LessonBook internal book = LessonBook(0xDd0e0ae4aE5103D9aad41fc2a483FcC0eA98A668);
    Credential internal credential = Credential(0x7488BcbFc997737129df58F6A929423df51EE454);
    Grader internal grader = Grader(0xA31268555BF9da44d6efe5F812a2B4A21C48eD9D);
    Fab internal fab = Fab(0x223A525F6C129A56049e91f1469E41474a0E9528);
    SilluTreasury internal treasury = SilluTreasury(0x27CD8ceeA211C11Beaa2869A5705637ED65635AD);
    ICircuits internal circuits = ICircuits(0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4);
    ITransistors internal parts = ITransistors(0x80a7EB72bC4E559c47304Efe6a0f6e73717df5Cb);
    IERC20 internal bem = IERC20(0x60e62Efa9405d6873C5deaBD4E6CC91c25363952);
    ICircuitFactory internal factory = ICircuitFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    address internal constant DEPLOYER = 0x7ba9f0169b73fB1766e100E16e5Ed37a925f5f01;
    address internal constant PAYOUT = 0x96E854aBDdc5C618ca843956d1303017b586aB75;

    uint256 internal constant RELAY_KEY = uint256(keccak256("sillu attack suite: fork-only relay"));
    uint256 internal constant ATTACKER_KEY = uint256(keccak256("sillu attack suite: attacker"));
    uint256 internal constant VICTIM_KEY = uint256(keccak256("sillu attack suite: victim"));

    address internal operator;
    address internal relay = vm.addr(RELAY_KEY);
    address internal attacker = vm.addr(ATTACKER_KEY);
    address internal victim = vm.addr(VICTIM_KEY);
    address internal stranger = makeAddr("stranger");
    uint256 internal tapeoutFee;

    /// Enters the fork and checks the scope. With `forge test --fork-url` the fork is the one forge
    /// already made; without it, or with ATTACK_FORK_BLOCK set, the fixture makes its own.
    function _enterFork() internal {
        uint256 pinned = vm.envOr("ATTACK_FORK_BLOCK", uint256(0));
        string memory rpc = vm.envOr("XLAYER_RPC_URL", string("https://xlayerrpc.okx.com"));
        if (pinned != 0) {
            vm.createSelectFork(rpc, pinned);
        } else if (block.chainid != XLAYER_MAINNET) {
            vm.createSelectFork(rpc);
        }
        require(block.chainid == XLAYER_MAINNET, "attack suites run only on a fork of chain 196");
        _checkScope();
        operator = fab.owner();
        tapeoutFee = circuits.TAPEOUT_FEE();
        vm.label(address(fab), "Fab");
        vm.label(address(grader), "Grader");
        vm.label(address(book), "LessonBook");
        vm.label(address(credential), "Credential");
        vm.label(address(circuits), "SilluCircuits");
        vm.label(address(parts), "SilluParts");
    }

    /// Every address the suites touch must be the one in the deployment record.
    function _checkScope() private view {
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/deployments/xlayer-mainnet.json"));
        require(vm.parseJsonUint(json, ".chainId") == XLAYER_MAINNET, "record is not for chain 196");
        require(vm.parseJsonAddress(json, ".course.lessonBook") == address(book), "LessonBook is not in the record");
        require(vm.parseJsonAddress(json, ".course.credential") == address(credential), "Credential is not in the record");
        require(vm.parseJsonAddress(json, ".course.grader") == address(grader), "Grader is not in the record");
        require(vm.parseJsonAddress(json, ".course.fab") == address(fab), "Fab is not in the record");
        require(vm.parseJsonAddress(json, ".sillu.treasury") == address(treasury), "Treasury is not in the record");
        require(vm.parseJsonAddress(json, ".sillu.processorCircuits") == address(circuits), "circuits not in the record");
        require(vm.parseJsonAddress(json, ".sillu.processorTransistors") == address(parts), "parts not in the record");
        require(vm.parseJsonAddress(json, ".tapeout.bem") == address(bem), "BEM is not in the record");
        require(vm.parseJsonAddress(json, ".tapeout.factory") == address(factory), "factory is not in the record");
        require(vm.parseJsonAddress(json, ".course.payout") == PAYOUT, "payout is not in the record");
        require(vm.parseJsonAddress(json, ".course.deployer") == DEPLOYER, "deployer is not in the record");
        require(address(fab).code.length != 0 && address(grader).code.length != 0, "no code at the live addresses");
    }

    /// Floats as the operator would fund them: 5 BEM and 1 OKB. On the fork only.
    function _fundFloats() internal {
        deal(address(bem), address(fab), bem.balanceOf(address(fab)) + 5e8);
        vm.deal(address(this), address(this).balance + 1 ether);
        fab.fundOkbFloat{value: 1 ether}();
    }

    /// Opens the free path on the fork with a relay key that exists nowhere else.
    function _openFreePath(uint64 dailyCap) internal {
        vm.startPrank(operator);
        fab.setRelay(relay);
        fab.setDailyFreeCap(dailyCap);
        vm.stopPrank();
    }

    /// A CourseRevision for the live course, built from Course.sol the way script/ReviseCourse.s.sol
    /// builds it.
    function _newRevision() internal returns (CourseRevision) {
        return new CourseRevision(
            book,
            fab,
            operator,
            Course.revisionCommitments(),
            Course.revisionPrices(),
            Course.REVISION_MAX_BEM_PER_CHIP
        );
    }

    /// The operator wallet's two offers: the LessonBook and the Fab, both to `to`.
    function _offer(address to) internal {
        vm.startPrank(operator);
        book.transferOwnership(to);
        fab.transferOwnership(to);
        vm.stopPrank();
    }

    /// The operator wallet's two accepts, after a run.
    function _acceptBack() internal {
        vm.startPrank(operator);
        book.acceptOwnership();
        fab.acceptOwnership();
        vm.stopPrank();
    }

    /// The course revision on the fork, as the operator wallet would sign it: deploy, two offers, the
    /// run sent by a stranger, two accepts. Changes nothing once lesson 12 is retired, which is the
    /// revision already live on chain. Returns the five new lesson ids in course order.
    function _reviseLiveCourse() internal returns (uint256[5] memory ids) {
        if (!book.lesson(Course.MEMORY_BIT).retired) {
            CourseRevision revision = _newRevision();
            _offer(address(revision));
            CourseRevision.Replacement[5] memory replacements = Course.revisionReplacements();
            vm.prank(stranger);
            revision.revise(replacements);
            _acceptBack();
        }
        uint256[17] memory course = CourseOrder.lessonIds(book);
        for (uint256 i = 0; i < Course.REVISED_LESSONS; ++i) {
            ids[i] = course[Course.REVISED_FIRST + i];
        }
    }

    function _nOut(uint256 lessonId) internal view returns (uint32) {
        return book.lesson(lessonId).nOut;
    }

    function _status(uint256 circuitId) internal view returns (Grader.Status status) {
        (status,,) = grader.statusOf(circuitId);
    }

    /// A paid tape-out at the live price, as a learner's wallet would send it.
    function _pay(address learner, uint256 lessonId, Netlist.Chip memory chip) internal returns (uint256 circuitId) {
        uint256 price = fab.priceOf(lessonId);
        uint32 nOut = _nOut(lessonId);
        vm.deal(learner, learner.balance + price);
        vm.prank(learner);
        circuitId = fab.tapeOut{value: price}(lessonId, chip.nl, chip.nIn, nOut);
    }

    /// The same tape-out, expected to be refused: returns the revert data.
    function _payRefused(address learner, uint256 lessonId, Netlist.Chip memory chip)
        internal
        returns (bytes memory reason)
    {
        uint256 price = fab.priceOf(lessonId);
        uint32 nOut = _nOut(lessonId);
        vm.deal(learner, learner.balance + price);
        bool ok;
        vm.prank(learner);
        (ok, reason) = address(fab).call{value: price}(abi.encodeCall(Fab.tapeOut, (lessonId, chip.nl, chip.nIn, nOut)));
        assertFalse(ok, "a tape-out that had to be refused went through");
    }

    function _reachSeed(uint256 circuitId, bytes32 blockHash) internal {
        uint256 seedBlock = grader.chip(circuitId).seedBlock;
        vm.roll(seedBlock + 1);
        vm.setBlockhash(seedBlock, blockHash);
    }

    function _gradeSampled(uint256 circuitId) internal returns (Grader.Status) {
        _reachSeed(circuitId, SEED_HASH);
        return grader.grade(circuitId);
    }

    /// Passes course lessons 1 to `upTo` for `learner` with the published reference designs, paid, at
    /// whatever ids they live under now (CourseOrder). ids[k] is the chip that passed course lesson k.
    function _passCourse(address learner, uint256 upTo) internal returns (uint256[17] memory ids) {
        uint256[17] memory lessons = CourseOrder.lessonIds(book);
        for (uint256 k = 1; k <= upTo; ++k) {
            ids[k] = _passLesson(learner, k, ids, lessons[k]);
        }
    }

    /// Passes course lesson `courseLesson` wherever it lives now.
    function _passLesson(address learner, uint256 courseLesson, uint256[17] memory ids) internal returns (uint256) {
        return _passLesson(learner, courseLesson, ids, CourseOrder.lessonIds(book)[courseLesson]);
    }

    function _passLesson(address learner, uint256 courseLesson, uint256[17] memory ids, uint256 lessonId)
        internal
        returns (uint256 id)
    {
        id = _pay(learner, lessonId, Course.referenceChip(courseLesson, address(circuits), ids));
        Grader.Status status = _status(id);
        if (status == Grader.Status.Waiting) status = _gradeSampled(id);
        assertEq(uint8(status), uint8(Grader.Status.Passed), "a reference chip did not pass its live lesson");
    }

    function _design(uint256 key, uint256 lessonId, Netlist.Chip memory chip, uint256 nonce)
        internal
        view
        returns (Fab.Design memory)
    {
        return Fab.Design({
            learner: vm.addr(key),
            lessonId: lessonId,
            netlistHash: keccak256(chip.nl),
            nIn: chip.nIn,
            nOut: _nOut(lessonId),
            nonce: nonce,
            deadline: block.timestamp + 1 hours
        });
    }

    function _signature(uint256 key, Fab.Design memory design) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, fab.designDigest(design));
        return abi.encodePacked(r, s, v);
    }

    /// What a learner signs for their next free chip of a lesson, with their signature.
    function _sign(uint256 key, uint256 lessonId, Netlist.Chip memory chip)
        internal
        view
        returns (Fab.Design memory design, bytes memory signature)
    {
        design = _design(key, lessonId, chip, fab.freeTriesUsed(vm.addr(key), lessonId));
        signature = _signature(key, design);
    }

    /// A free tape-out as the fork-only relay would send it.
    function _sponsor(uint256 key, uint256 lessonId, Netlist.Chip memory chip) internal returns (uint256 circuitId) {
        (Fab.Design memory design, bytes memory signature) = _sign(key, lessonId, chip);
        vm.prank(relay);
        circuitId = fab.tapeOutSponsored(design, signature, chip.nl);
    }

    /// The relay's call, expected to be refused: returns the revert data.
    function _sponsorRefused(address caller, Fab.Design memory design, bytes memory signature, bytes memory netlist)
        internal
        returns (bytes memory reason)
    {
        bool ok;
        vm.prank(caller);
        (ok, reason) = address(fab).call(abi.encodeCall(Fab.tapeOutSponsored, (design, signature, netlist)));
        assertFalse(ok, "a free tape-out that had to be refused went through");
    }

    function _selector(bytes memory reason) internal pure returns (bytes4) {
        return reason.length < 4 ? bytes4(0) : bytes4(reason);
    }

    /// Tapes a chip out straight on the Sillu processor, around the Fab, paying TapeOut itself.
    function _tapeOutAroundTheFab(address maker, Netlist.Chip memory chip, uint32 nOut) internal returns (uint256 id) {
        if (chip.nands > 0) _buyParts(maker, parts.NAND(), chip.nands);
        if (chip.latches > 0) _buyParts(maker, parts.LATCH(), chip.latches);
        vm.deal(maker, maker.balance + tapeoutFee);
        vm.prank(maker);
        id = circuits.tapeout{value: tapeoutFee}(chip.nl, chip.nIn, nOut);
    }

    function _buyParts(address buyer, uint256 id, uint256 amount) internal {
        uint256 cost = parts.mintPrice() * amount + parts.protocolFee();
        deal(address(bem), buyer, bem.balanceOf(buyer) + cost);
        vm.startPrank(buyer);
        bem.approve(address(parts), cost);
        parts.mint(id, amount);
        vm.stopPrank();
    }

    /// A chip with the right pins that answers one on every output pin, whatever goes in.
    function _allOnes(uint32 nIn, uint32 nOut) internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(nIn);
        for (uint256 i = 0; i < nOut; ++i) {
            Netlist.nand(c, Netlist.LOW, Netlist.LOW);
        }
    }

    /// A chip with the right pins that answers zero on every output pin.
    function _allZeros(uint32 nIn, uint32 nOut) internal pure returns (Netlist.Chip memory c) {
        c = Netlist.start(nIn);
        for (uint256 i = 0; i < nOut; ++i) {
            Netlist.nand(c, Netlist.HIGH, Netlist.HIGH);
        }
    }

    /// A chip that is one reuse of `inner` and nothing else: every input passed through, every
    /// output taken as it comes. It computes exactly what `inner` computes.
    function _wrapper(uint256 inner, uint32 nIn, uint32 nOut) internal view returns (Netlist.Chip memory c) {
        c = Netlist.start(nIn);
        uint24[] memory ins = new uint24[](nIn);
        for (uint256 i = 0; i < nIn; ++i) {
            ins[i] = Netlist.pin(c, i);
        }
        Netlist.ref(c, address(circuits), inner, ins, uint8(nOut));
    }
}
