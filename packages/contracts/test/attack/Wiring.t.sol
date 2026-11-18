// Attacks on the operator's powers and on how the live contracts point at each other (O1, O2, M2, CR1, G13, L1). Run against the contracts live on X Layer, in a fork. Tests named test_Documented_ carry out something the threat model names as a power of a trusted key and assert exactly what it says happens; every other test asserts that an attack is refused. Not covered here: who holds the operator and payout keys off chain, which no test can see, and the docs page O2 asks for, which does not exist yet.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {AttackFixture} from "./AttackFixture.t.sol";
import {LessonBook} from "../../src/LessonBook.sol";
import {Credential} from "../../src/Credential.sol";
import {Grader} from "../../src/Grader.sol";
import {Fab} from "../../src/Fab.sol";
import {Course} from "../../script/course/Course.sol";
import {Netlist} from "../../script/course/Netlist.sol";
import {Chips} from "../../script/course/Chips.sol";
import {CourseOrder} from "../CourseOrder.sol";

contract WiringAttackTest is AttackFixture {
    function setUp() public {
        _enterFork();
    }

    // ---------------------------------------------------------------- O1: what is live

    function test_Live_EveryContractPointsWhereTheRecordSays() public view {
        assertEq(address(fab.circuits()), address(circuits), "Fab: processor");
        assertEq(address(fab.parts()), address(parts), "Fab: parts");
        assertEq(address(fab.bem()), address(bem), "Fab: BEM");
        assertEq(address(fab.book()), address(book), "Fab: LessonBook");
        assertEq(address(fab.grader()), address(grader), "Fab: Grader");
        assertEq(fab.payout(), PAYOUT, "Fab: payout");
        assertEq(grader.fab(), address(fab), "Grader: Fab");
        assertEq(address(grader.circuits()), address(circuits), "Grader: processor");
        assertEq(address(grader.book()), address(book), "Grader: LessonBook");
        assertEq(address(grader.credential()), address(credential), "Grader: Credential");
        assertEq(credential.grader(), address(grader), "Credential: Grader");
        assertEq(address(credential.book()), address(book), "Credential: LessonBook");
        assertEq(treasury.payout(), PAYOUT, "Treasury: payout");
        assertEq(address(treasury.circuits()), address(circuits), "Treasury: processor");
        assertEq(parts.creator(), address(treasury), "processor: creator");
        assertEq(parts.circuits(), address(circuits), "parts: paired circuits");
        assertEq(circuits.transistors(), address(parts), "circuits: paired parts");
        assertTrue(factory.isCPU(address(circuits)), "the processor is one TapeOut's factory made");
        assertEq(fab.freeTriesPerLesson(), 3, "free tries per lesson");
        assertEq(PAYOUT.code.length, 0, "the payout address is a plain wallet, so it cannot refuse a withdrawal");
    }

    /// The code at each live address is the source in packages/contracts/src, compiled with this
    /// project's settings: byte for byte the local build, except where the build leaves zeros for a
    /// value fixed at deploy. For the four course contracts that includes the metadata hash at the
    /// end of the code, which covers the source text itself.
    function test_Live_CodeIsTheSourceInThisRepository() public view {
        _sameCode(address(book), "LessonBook.sol:LessonBook", 0);
        _sameCode(address(credential), "Credential.sol:Credential", 0);
        _sameCode(address(grader), "Grader.sol:Grader", 0);
        _sameCode(address(fab), "Fab.sol:Fab", 0);
    }

    /// The treasury went live on 13 November, and src/interfaces/ITapeOut.sol, which it imports,
    /// gained seven lines after that. Its instructions are byte for byte the local build; only the
    /// 53-byte metadata trailer, a hash over the source text, is left out of the comparison.
    function test_Live_TreasuryInstructionsAreTheSourceInThisRepository() public view {
        _sameCode(address(treasury), "SilluTreasury.sol:SilluTreasury", 53);
    }

    function _sameCode(address live, string memory artifact, uint256 trailer) internal view {
        bytes memory built = vm.getDeployedCode(artifact);
        bytes memory onChain = live.code;
        assertEq(onChain.length, built.length, string.concat(artifact, ": code length differs from the local build"));
        uint256 fixedAtDeploy;
        for (uint256 i = 0; i < built.length - trailer; ++i) {
            if (built[i] != onChain[i]) {
                assertEq(uint8(built[i]), 0, string.concat(artifact, ": live code differs from the local build"));
                ++fixedAtDeploy;
            }
        }
        assertLt(fixedAtDeploy, built.length / 4, string.concat(artifact, ": more differing bytes than deploy-time values explain"));
    }

    /// G13 and L1: every live lesson is, field for field and byte for byte, the course data in
    /// script/course, which the public test passes reference chips through: the 16 lessons as they
    /// went live, and once the course revision has run, the five that replaced lessons 12 to 16,
    /// found by following the course in order.
    function test_Live_LessonsAreTheCourseDataInThisRepository() public view {
        uint256[17] memory lessons = CourseOrder.lessonIds(book);
        bool revised = lessons[Course.REVISED_FIRST] != Course.REVISED_FIRST;
        assertEq(
            book.lessonCount(),
            revised ? Course.LESSONS + Course.REVISED_LESSONS : Course.LESSONS,
            "the 16 lessons, and the revision's five once it has run"
        );
        for (uint256 k = Course.REVISED_FIRST; revised && k <= Course.LESSONS; ++k) {
            (LessonBook.Lesson memory want, bytes memory tests) = Course.revisedLesson(k);
            assertEq(keccak256(abi.encode(book.lesson(lessons[k]))), keccak256(abi.encode(want)), string.concat(Course.name(k), ": revised limits"));
            assertEq(keccak256(book.rowsOf(lessons[k])), keccak256(tests), string.concat(Course.name(k), ": revised test table"));
            assertEq(book.nameOf(lessons[k]), Course.name(k), "revised name");
            uint256[] memory required = book.requiredLessons(lessons[k]);
            assertEq(required.length, 1, "one required lesson");
            assertEq(required[0], lessons[k - 1], string.concat(Course.name(k), ": requires the lesson before it"));
        }
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            (LessonBook.Lesson memory want, bytes memory tests) = Course.lesson(k);
            LessonBook.Lesson memory got = book.lesson(k);
            bool retired = got.retired;
            got.retired = false;
            assertEq(keccak256(abi.encode(got)), keccak256(abi.encode(want)), string.concat(Course.name(k), ": limits"));
            assertEq(keccak256(book.rowsOf(k)), keccak256(tests), string.concat(Course.name(k), ": test table"));
            assertEq(book.nameOf(k), Course.name(k), "name");
            assertEq(
                keccak256(abi.encode(book.requiredLessons(k))),
                keccak256(abi.encode(Course.requiredLessons(k))),
                string.concat(Course.name(k), ": required lessons")
            );
            if (retired) console.log("note: live lesson is retired:", k);
        }
    }

    /// The live state this audit ran against, printed for the record.
    function test_Live_PrintState() public view {
        console.log("fork block", block.number);
        console.log("Fab operator", fab.owner());
        console.log("Fab pending operator", fab.pendingOwner());
        console.log("LessonBook operator", book.owner());
        console.log("relay", fab.relay());
        console.log("daily free cap", fab.dailyFreeCap());
        console.log("BEM ceiling per chip", fab.maxBemPerChip());
        console.log("OKB income", fab.okbIncome());
        console.log("OKB float", fab.okbFloat());
        console.log("BEM float", bem.balanceOf(address(fab)));
        console.log("Fab OKB balance", address(fab).balance);
        console.log("paused", fab.paused());
        console.log("chips on the Sillu processor", circuits.nextId());
        console.log("credentials issued", credential.issued());
        console.log("part income waiting in the processor", parts.owed(address(treasury)));
    }

    // ---------------------------------------------------------------- the operator role

    /// The finding this audit raises about the operator: while this test fails, the key that
    /// deployed the course from a development machine still holds every operator power listed
    /// below. It passes once the hand-over to the payout wallet has been accepted on chain.
    /// Finding 1 of the audit: the deploy key must not stay the operator. Both contracts were handed
    /// to the payout wallet, which accepted on 18 Nov 2026; nothing is left on offer.
    function test_Operator_IsNoLongerTheDeployKey() public view {
        assertEq(fab.owner(), PAYOUT, "the Fab's operator is not the payout wallet");
        assertEq(book.owner(), PAYOUT, "the LessonBook's operator is not the payout wallet");
        assertEq(fab.pendingOwner(), address(0), "the Fab is still on offer");
        assertEq(book.pendingOwner(), address(0), "the LessonBook is still on offer");
    }

    function testFuzz_Stranger_HasNoOperatorPower(address who) public {
        vm.assume(who != operator && who != book.owner() && who != fab.pendingOwner() && who != book.pendingOwner());
        bytes memory denied = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, who);
        (LessonBook.Lesson memory l, bytes memory tests) = Course.lesson(Course.NOT);

        vm.startPrank(who);
        vm.expectRevert(denied);
        fab.setPrice(1, 0);
        vm.expectRevert(denied);
        fab.setFree(4, true);
        vm.expectRevert(denied);
        fab.setDailyFreeCap(1);
        vm.expectRevert(denied);
        fab.setRelay(who);
        vm.expectRevert(denied);
        fab.setMaxBemPerChip(type(uint256).max);
        vm.expectRevert(denied);
        fab.pause();
        vm.expectRevert(denied);
        fab.unpause();
        vm.expectRevert(denied);
        fab.withdrawIncome(0);
        vm.expectRevert(denied);
        fab.withdrawFloat(0, 0);
        vm.expectRevert(denied);
        fab.transferOwnership(who);
        vm.expectRevert(denied);
        fab.acceptOwnership();
        vm.expectRevert(denied);
        book.addLesson("Free credential", l, tests, new uint256[](0));
        vm.expectRevert(denied);
        book.retire(1);
        vm.expectRevert(denied);
        book.transferOwnership(who);
        vm.expectRevert(denied);
        book.acceptOwnership();
        vm.stopPrank();
    }

    /// O2: with no operator a wrong lesson could never be retired and the floats never withdrawn.
    function test_Operator_CannotBeRenouncedAway() public {
        vm.startPrank(operator);
        vm.expectRevert(Fab.RenounceDisabled.selector);
        fab.renounceOwnership();
        vm.stopPrank();
        vm.startPrank(book.owner());
        vm.expectRevert(LessonBook.RenounceDisabled.selector);
        book.renounceOwnership();
        vm.stopPrank();
    }

    /// Bricking the hand-over: an offer to a wrong or dead address takes nothing, can be replaced,
    /// and the wallet offered can do nothing until it accepts.
    function test_HandOver_AWrongOfferTakesNothingAndCanBeReplaced() public {
        address dead = address(0xdead);
        // The operator is the payout wallet since 18 Nov 2026, so the hand-on goes to a third wallet.
        address next = makeAddr("next operator");
        vm.prank(operator);
        fab.transferOwnership(dead);
        assertEq(fab.owner(), operator, "an offer alone moved the role");

        vm.prank(dead);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, dead));
        fab.setRelay(dead);

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        fab.acceptOwnership();

        vm.prank(operator);
        fab.transferOwnership(next);
        vm.prank(dead);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, dead));
        fab.acceptOwnership();

        vm.prank(next);
        fab.acceptOwnership();
        assertEq(fab.owner(), next, "the wallet offered last holds the role");
        vm.prank(operator);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, operator));
        fab.pause();
    }

    /// O1 and M2: after the operator has used every setting it has, at its extremes, nothing about
    /// a maker, a result, a lesson, the wiring or the payout address has moved.
    function test_Operator_NoSettingTouchesAMakerAResultALessonOrTheWiring() public {
        bytes32 before = _fingerprint();
        uint256 computer = CourseOrder.lessonIds(book)[Course.SILLU4];
        vm.startPrank(operator);
        for (uint256 k = 1; k <= book.lessonCount(); ++k) {
            fab.setPrice(k, type(uint256).max);
            if (book.lesson(k).tests == 0) fab.setFree(k, true);
        }
        fab.setDailyFreeCap(type(uint64).max);
        fab.setRelay(operator);
        fab.setMaxBemPerChip(type(uint256).max);
        fab.pause();
        fab.unpause();
        fab.withdrawIncome(fab.okbIncome());
        fab.withdrawFloat(fab.okbFloat(), bem.balanceOf(address(fab)));
        vm.stopPrank();
        vm.prank(book.owner());
        book.retire(computer);
        assertEq(_fingerprint(), before, "an operator setting changed a maker, a result, a lesson or the wiring");
    }

    /// Makers, results, records, credentials, lesson data and wiring of the live course.
    function _fingerprint() internal view returns (bytes32 h) {
        h = keccak256(
            abi.encode(
                fab.circuits(), fab.parts(), fab.bem(), fab.book(), fab.grader(), fab.payout(), grader.fab(),
                grader.credential(), credential.grader(), credential.issued(), fab.freeTriesPerLesson()
            )
        );
        uint256 last = circuits.nextId();
        for (uint256 id = 1; id <= last; ++id) {
            (address maker, uint256 lessonId) = fab.chipOf(id);
            h = keccak256(abi.encode(h, maker, lessonId, grader.chip(id), grader.sameDesignAs(id), grader.designOf(id)));
        }
        for (uint256 k = 1; k <= book.lessonCount(); ++k) {
            LessonBook.Lesson memory l = book.lesson(k);
            l.retired = false;
            h = keccak256(abi.encode(h, l, book.rowsOf(k), book.requiredLessons(k), grader.recordOf(k)));
            h = keccak256(abi.encode(h, grader.passOf(DEPLOYER, k), credential.tokenOf(DEPLOYER, k)));
        }
    }

    // ---------------------------------------------------------------- CR1 on the live tokens

    function test_Credential_NobodyButTheGraderIssues() public {
        address[4] memory callers = [stranger, operator, address(fab), relay];
        for (uint256 i = 0; i < callers.length; ++i) {
            vm.prank(callers[i]);
            vm.expectRevert(Credential.OnlyGrader.selector);
            credential.issue(callers[i], 16, 19);
        }
    }

    /// The 16 live credentials: their holder cannot move, approve or burn one, by any entry point.
    function test_Credential_ALiveTokenCannotBeMovedOrApproved() public {
        uint256 token = credential.tokenOf(DEPLOYER, 16);
        assertGt(token, 0, "the deployer's lesson 16 credential exists");
        address holder = credential.ownerOf(token);

        vm.startPrank(holder);
        vm.expectRevert(Credential.NonTransferable.selector);
        credential.transferFrom(holder, stranger, token);
        vm.expectRevert(Credential.NonTransferable.selector);
        credential.safeTransferFrom(holder, stranger, token);
        vm.expectRevert(Credential.NonTransferable.selector);
        credential.safeTransferFrom(holder, stranger, token, "");
        vm.expectRevert(Credential.NonTransferable.selector);
        credential.approve(stranger, token);
        vm.expectRevert(Credential.NonTransferable.selector);
        credential.setApprovalForAll(stranger, true);
        vm.expectRevert(Credential.NonTransferable.selector);
        credential.transferFrom(holder, address(0xdead), token);
        vm.stopPrank();
        assertEq(credential.ownerOf(token), holder, "the credential moved");
        assertTrue(credential.locked(token), "ERC-5192 locked");
    }

    /// CR2 on the 16 live tokens: each one's metadata is a data URI holding JSON that parses, names
    /// its lesson, and carries nothing but the characters a lesson name may hold.
    function test_Credential_LiveMetadataParsesAndHoldsOnlySafeText() public view {
        uint256 issued = credential.issued();
        assertGe(issued, 16, "the 16 reference credentials exist");
        for (uint256 token = 1; token <= 16; ++token) {
            bytes memory uri = bytes(credential.tokenURI(token));
            bytes memory prefix = "data:application/json;base64,";
            for (uint256 i = 0; i < prefix.length; ++i) {
                assertEq(uri[i], prefix[i], "not a JSON data URI");
            }
            bytes memory encoded = new bytes(uri.length - prefix.length);
            for (uint256 i = 0; i < encoded.length; ++i) {
                encoded[i] = uri[prefix.length + i];
            }
            string memory jsonText = string(Base64.decode(string(encoded)));
            Credential.Pass memory pass = credential.passOf(token);
            string memory name = vm.parseJsonString(jsonText, ".name");
            assertEq(name, string.concat("Sillu: ", book.nameOf(pass.lessonId)), "token name");
            assertEq(vm.parseJsonUint(jsonText, ".attributes[2].value"), pass.circuitId, "chip in the metadata");
            bytes memory text = bytes(name);
            for (uint256 i = 0; i < text.length; ++i) {
                bytes1 c = text[i];
                bool safe = (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A) || c == 0x20 || c == 0x2D || c == 0x3A;
                assertTrue(safe, "a character in a token name that a page could act on");
            }
        }
    }

    // ---------------------------------------------------------------- what the operator key can do today

    /// Named in O2 only as "the two-step hand-over": whoever holds the operator key can hand both
    /// contracts to a wallet of their own in two transactions, and the old key is then locked out
    /// for good. Nothing on chain can undo it.
    function test_Documented_OperatorKey_CanTakeBothContractsForGood() public {
        address thief = makeAddr("holder of a stolen operator key");
        vm.startPrank(operator);
        fab.transferOwnership(thief);
        book.transferOwnership(thief);
        vm.stopPrank();
        vm.startPrank(thief);
        fab.acceptOwnership();
        book.acceptOwnership();
        vm.stopPrank();

        assertEq(fab.owner(), thief, "Fab");
        assertEq(book.owner(), thief, "LessonBook");
        vm.prank(operator);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, operator));
        fab.pause();
        assertEq(fab.payout(), PAYOUT, "the money can still only go to the payout wallet");
    }

    /// O2 names retiring a lesson. Carried out in full: one transaction per live lesson ends the
    /// course for every new chip, and no function brings a lesson back.
    function test_Documented_OperatorKey_CanRetireEveryLessonForGood() public {
        _fundFloats();
        uint256 computer = CourseOrder.lessonIds(book)[Course.SILLU4];
        vm.startPrank(book.owner());
        for (uint256 k = 1; k <= book.lessonCount(); ++k) {
            if (!book.lesson(k).retired) book.retire(k);
        }
        vm.stopPrank();

        bytes memory reason = _payRefused(attacker, Course.NOT, Chips.notGate());
        assertEq(_selector(reason), Fab.LessonRetired.selector, "a retired lesson took a chip");
        reason = _payRefused(attacker, computer, _allZeros(7, 9));
        assertEq(reason, abi.encodeWithSelector(Fab.LessonRetired.selector, computer), "the course's last lesson took a chip");
        assertEq(grader.passOf(DEPLOYER, 16), 19, "passes already made stay");
        assertEq(credential.ownerOf(credential.tokenOf(DEPLOYER, 16)), DEPLOYER, "and so do credentials");
    }

    /// O2 names adding a lesson with wrong tests. Carried out: the operator key adds a lesson that
    /// borrows a real lesson's name, requires nothing and is passed by one NAND gate, and receives
    /// a credential whose metadata reads "Sillu: Sillu-4 computer". Only its lesson number, the
    /// next free one, tells it from the real one.
    function test_Documented_OperatorKey_CanMintALookAlikeCredential() public {
        _fundFloats();
        uint256 computer = CourseOrder.lessonIds(book)[Course.SILLU4];
        (LessonBook.Lesson memory l, bytes memory tests) = Course.lesson(Course.NOT);
        vm.startPrank(operator);
        uint256 fake = book.addLesson("Sillu-4 computer", l, tests, new uint256[](0));
        fab.setPrice(fake, tapeoutFee);
        vm.stopPrank();

        uint256 chip = _pay(attacker, fake, Chips.notGate());
        uint256 token = credential.tokenOf(attacker, fake);
        assertEq(grader.passedBy(chip), attacker, "passed the look-alike lesson");
        assertEq(credential.ownerOf(token), attacker, "holds a credential for it");
        assertEq(book.nameOf(fake), book.nameOf(computer), "under the real lesson's name");
        assertEq(fake, book.lessonCount(), "told apart only by its number");
        assertTrue(fake != computer, "a new lesson, not the real one");
        assertEq(credential.tokenOf(attacker, computer), 0, "the real computer lesson has no credential for this wallet");
    }

    /// O2 names the relay and the daily cap. Carried out with funded floats: the operator key names
    /// itself relay, lifts the cap, and burns the floats on free chips for wallets it makes up.
    /// Each chip costs the floats TapeOut's fee and one parts purchase; none of it reaches the key.
    function test_Documented_OperatorKey_CanBurnTheFloatsButNotTakeThem() public {
        _fundFloats();
        uint256 okbFloat = fab.okbFloat();
        uint256 bemFloat = bem.balanceOf(address(fab));
        uint256 keyOkb = operator.balance;
        uint256 keyBem = bem.balanceOf(operator);
        vm.startPrank(operator);
        fab.setRelay(operator);
        fab.setDailyFreeCap(type(uint64).max);
        vm.stopPrank();

        Netlist.Chip memory chip = Chips.notGate();
        uint256 chips = 5;
        for (uint256 i = 0; i < chips; ++i) {
            uint256 key = uint256(keccak256(abi.encode("made-up learner", i)));
            Fab.Design memory design = _design(key, Course.NOT, chip, 0);
            bytes memory signature = _signature(key, design);
            vm.prank(operator);
            fab.tapeOutSponsored(design, signature, chip.nl);
        }
        assertEq(okbFloat - fab.okbFloat(), chips * tapeoutFee, "OKB burned per chip is TapeOut's fee");
        assertEq(bemFloat - bem.balanceOf(address(fab)), chips * (parts.protocolFee() + parts.mintPrice()), "BEM burned per chip");
        assertLe(operator.balance, keyOkb, "OKB reached the key");
        assertEq(bem.balanceOf(operator), keyBem, "BEM reached the key");
        console.log("OKB float burned per free chip (wei)", tapeoutFee);
        console.log("BEM float burned per free chip (base units)", parts.protocolFee() + parts.mintPrice());
    }
}
