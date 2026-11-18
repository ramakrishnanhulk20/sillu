// Attacks on the free path as the Fab enforces it on chain (S1, S2, S7, G8, R4, R6), carried out against the live Fab in a fork. The fork's relay is a key made up for these tests and named with setRelay by the impersonated operator; the real relay key is never read. Tests named test_Documented_ carry out what the threat model says a stolen relay key can do and assert that it is that and no more; every other test asserts a refusal. Not covered here: the relay server's own checks, which run before the Fab ever sees a request (packages/relay/test/attack), and contract wallets, which the free path refuses by design.
// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {console} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {AttackFixture} from "./AttackFixture.t.sol";
import {Grader} from "../../src/Grader.sol";
import {Fab} from "../../src/Fab.sol";
import {Course} from "../../script/course/Course.sol";
import {Netlist} from "../../script/course/Netlist.sol";
import {Chips} from "../../script/course/Chips.sol";
import {CourseOrder} from "../CourseOrder.sol";

/// A contract wallet in the ERC-1271 style: it would vouch for anything its owner signed.
contract ContractWallet {
    address internal immutable walletOwner;

    constructor(address walletOwner_) {
        walletOwner = walletOwner_;
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        return ECDSA.recover(hash, signature) == walletOwner ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}

contract FreePathAttackTest is AttackFixture {
    using Netlist for Netlist.Chip;

    uint256 internal constant N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    function setUp() public {
        _enterFork();
        _fundFloats();
    }

    /// The digest of a design under a domain of the test's choosing.
    function _digestUnder(Fab.Design memory d, string memory name, string memory version, uint256 chainId, address verifier)
        internal
        view
        returns (bytes32)
    {
        bytes32 domain = keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256(bytes(name)), keccak256(bytes(version)), chainId, verifier));
        bytes32 structHash = keccak256(
            abi.encode(fab.DESIGN_TYPEHASH(), d.learner, d.lessonId, d.netlistHash, d.nIn, d.nOut, d.nonce, d.deadline)
        );
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    function _pack(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _noTryWasSpent(address learner) internal view {
        for (uint256 k = 1; k <= 3; ++k) {
            assertEq(fab.freeTriesUsed(learner, k), 0, "a free try was spent without the learner's signature");
        }
    }

    // ---------------------------------------------------------------- who may call (S2)

    /// As the course stands on chain, with whatever relay the Fab names, nobody else gets a free chip.
    function testFuzz_Free_OnlyTheNamedRelayMayCall(address caller) public {
        vm.assume(caller != fab.relay());
        Netlist.Chip memory chip = Chips.notGate();
        Fab.Design memory design = _design(ATTACKER_KEY, Course.NOT, chip, 0);
        bytes memory reason = _sponsorRefused(caller, design, _signature(ATTACKER_KEY, design), chip.nl);
        assertEq(_selector(reason), Fab.OnlyRelay.selector, "someone other than the relay got a free chip");
    }

    /// S2 and R6: only lessons the operator marked free, and no lesson that samples its tests can
    /// be marked, so the relay never has to send a grading call.
    function test_Free_OnlyMarkedLessonsAndNeverASampledOne() public {
        _openFreePath(10);
        _passCourse(attacker, 3);
        Netlist.Chip memory xor = Chips.xorGate();
        Fab.Design memory design = _design(ATTACKER_KEY, Course.XOR, xor, 0);
        bytes memory reason = _sponsorRefused(relay, design, _signature(ATTACKER_KEY, design), xor.nl);
        assertEq(reason, abi.encodeWithSelector(Fab.LessonNotFree.selector, Course.XOR), "a lesson not marked free was sponsored");

        uint256[17] memory lessons = CourseOrder.lessonIds(book);
        uint256 sampled;
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            if (book.lesson(lessons[k]).tests == 0) continue;
            vm.prank(operator);
            vm.expectRevert(abi.encodeWithSelector(Fab.LessonNotGradedInTapeOut.selector, lessons[k]));
            fab.setFree(lessons[k], true);
            ++sampled;
        }
        // The adder, the ALU and Sillu-4 sample their runs; after the revision the memory bit, the
        // register and the counter do too.
        assertGe(sampled, 3, "fewer sampled lessons than the course has");
    }

    // ---------------------------------------------------------------- the signature (S1)

    /// Replay, and two signatures for one try: a signature spends once, and dies the moment any
    /// later one of the same learner for the same lesson is accepted. One for a later try is no
    /// good early either.
    function test_Free_ASignatureSpendsOnceAndDiesWithItsTry() public {
        _openFreePath(10);
        Netlist.Chip memory wrong = _allOnes(1, 1);
        Netlist.Chip memory right = Chips.notGate();
        Fab.Design memory first = _design(ATTACKER_KEY, Course.NOT, wrong, 0);
        Fab.Design memory rival = _design(ATTACKER_KEY, Course.NOT, right, 0);
        Fab.Design memory early = _design(ATTACKER_KEY, Course.NOT, right, 2);
        bytes memory firstSig = _signature(ATTACKER_KEY, first);
        bytes memory rivalSig = _signature(ATTACKER_KEY, rival);

        bytes memory reason = _sponsorRefused(relay, early, _signature(ATTACKER_KEY, early), right.nl);
        assertEq(reason, abi.encodeWithSelector(Fab.StaleSignature.selector, 0, 2), "a signature for a later try was taken early");

        vm.prank(relay);
        fab.tapeOutSponsored(first, firstSig, wrong.nl);
        uint256 okbFloat = fab.okbFloat();
        uint256 bemFloat = bem.balanceOf(address(fab));

        reason = _sponsorRefused(relay, first, firstSig, wrong.nl);
        assertEq(reason, abi.encodeWithSelector(Fab.StaleSignature.selector, 1, 0), "a signature was replayed");
        reason = _sponsorRefused(relay, rival, rivalSig, right.nl);
        assertEq(reason, abi.encodeWithSelector(Fab.StaleSignature.selector, 1, 0), "a second signature for a spent try was taken");
        assertEq(fab.okbFloat(), okbFloat, "a refused replay spent the OKB float");
        assertEq(bem.balanceOf(address(fab)), bemFloat, "a refused replay spent the BEM float");
        assertEq(fab.freeTriesUsed(attacker, Course.NOT), 1, "one try spent, no more");
    }

    /// Malleability and odd encodings: the high-s twin, v of 0 or 1, the 64-byte compact form, a
    /// padded 66-byte form, an empty one and all zeros are each refused, and spend nothing.
    function test_Free_MalleableAndMisshapenSignaturesAreRefused() public {
        _openFreePath(10);
        Netlist.Chip memory chip = Chips.notGate();
        Fab.Design memory design = _design(ATTACKER_KEY, Course.NOT, chip, 0);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ATTACKER_KEY, fab.designDigest(design));
        bytes32 twin = bytes32(N - uint256(s));
        uint8 otherV = v == 27 ? 28 : 27;

        bytes[7] memory forged = [
            abi.encodePacked(r, twin, otherV),
            abi.encodePacked(r, s, uint8(v - 27)),
            abi.encodePacked(r, twin, uint8(otherV - 27)),
            abi.encodePacked(r, bytes32((uint256(v - 27) << 255) | uint256(s))),
            abi.encodePacked(r, s, v, uint8(0)),
            bytes(""),
            new bytes(65)
        ];
        bytes4[7] memory why = [
            ECDSA.ECDSAInvalidSignatureS.selector,
            ECDSA.ECDSAInvalidSignature.selector,
            ECDSA.ECDSAInvalidSignatureS.selector,
            ECDSA.ECDSAInvalidSignatureLength.selector,
            ECDSA.ECDSAInvalidSignatureLength.selector,
            ECDSA.ECDSAInvalidSignatureLength.selector,
            ECDSA.ECDSAInvalidSignature.selector
        ];
        for (uint256 i = 0; i < forged.length; ++i) {
            bytes memory reason = _sponsorRefused(relay, design, forged[i], chip.nl);
            assertEq(_selector(reason), why[i], "a misshapen signature was refused for another reason");
        }
        _noTryWasSpent(attacker);

        vm.prank(relay);
        uint256 id = fab.tapeOutSponsored(design, abi.encodePacked(r, s, v), chip.nl);
        assertEq(fab.makerOf(id), attacker, "the one canonical signature is the one that works");
    }

    /// Cross-chain and cross-contract reuse: the same design signed under any other domain (chain
    /// 1, another contract, another name or version) is not the learner's signature here, and a
    /// signature made for this Fab stops working if the chain id under it changes.
    function test_Free_ASignatureForAnotherChainOrContractIsRefused() public {
        _openFreePath(10);
        Netlist.Chip memory chip = Chips.notGate();
        Fab.Design memory design = _design(ATTACKER_KEY, Course.NOT, chip, 0);
        assertEq(_digestUnder(design, "Sillu Fab", "1", 196, address(fab)), fab.designDigest(design), "the test's digest is the Fab's");

        bytes32[4] memory others = [
            _digestUnder(design, "Sillu Fab", "1", 1, address(fab)),
            _digestUnder(design, "Sillu Fab", "1", 196, address(grader)),
            _digestUnder(design, "Sillu Fab", "2", 196, address(fab)),
            _digestUnder(design, "Sillu Fab ", "1", 196, address(fab))
        ];
        for (uint256 i = 0; i < others.length; ++i) {
            bytes memory reason = _sponsorRefused(relay, design, _pack(ATTACKER_KEY, others[i]), chip.nl);
            assertEq(_selector(reason), Fab.WrongSigner.selector, "a signature for another domain was taken");
        }

        bytes memory genuine = _signature(ATTACKER_KEY, design);
        vm.chainId(1);
        bytes memory onAnotherChain = _sponsorRefused(relay, design, genuine, chip.nl);
        assertEq(_selector(onAnotherChain), Fab.WrongSigner.selector, "the Fab took its signature on another chain");
        vm.chainId(196);
        _noTryWasSpent(attacker);
    }

    /// Every field a learner signs is bound: the relay changing any one of them, or the netlist,
    /// after the learner signed turns the signature into somebody else's.
    function test_Free_ChangingAnySignedFieldBreaksTheSignature() public {
        _openFreePath(10);
        Netlist.Chip memory chip = Chips.notGate();
        Netlist.Chip memory other = _allOnes(1, 1);
        Fab.Design memory signed = _design(VICTIM_KEY, Course.NOT, chip, 0);
        bytes memory signature = _signature(VICTIM_KEY, signed);

        for (uint256 field = 0; field < 7; ++field) {
            Fab.Design memory d = _design(VICTIM_KEY, Course.NOT, chip, 0);
            bytes memory netlist = chip.nl;
            if (field == 0) d.learner = attacker;
            if (field == 1) d.lessonId = Course.AND;
            if (field == 2) (d.netlistHash, netlist) = (keccak256(other.nl), other.nl);
            if (field == 3) d.nIn = 2;
            if (field == 4) d.nOut = 2;
            if (field == 5) d.nonce = 1;
            if (field == 6) d.deadline = signed.deadline + 1;
            bytes memory reason = _sponsorRefused(relay, d, signature, netlist);
            assertEq(_selector(reason), Fab.WrongSigner.selector, "a changed design kept its signature");
        }
        bytes memory swapped = _sponsorRefused(relay, signed, signature, other.nl);
        assertEq(_selector(swapped), Fab.NetlistHashMismatch.selector, "another netlist was taped out under the signature");
        _noTryWasSpent(victim);
    }

    function test_Free_ADeadlineThatHasPassedIsRefused() public {
        _openFreePath(10);
        Netlist.Chip memory chip = Chips.notGate();
        Fab.Design memory design = _design(ATTACKER_KEY, Course.NOT, chip, 0);
        bytes memory signature = _signature(ATTACKER_KEY, design);
        vm.warp(design.deadline + 1);
        bytes memory reason = _sponsorRefused(relay, design, signature, chip.nl);
        assertEq(reason, abi.encodeWithSelector(Fab.SignatureExpired.selector, design.deadline), "an expired signature was taken");
    }

    // ---------------------------------------------------------------- who the maker is (G8)

    /// G8: the relay key, even stolen, cannot put a chip in a wallet's name or spend that wallet's
    /// tries without that wallet's own signature. Tried three ways.
    function test_Free_TheRelayCannotNameAMakerOrSpendTheirTries() public {
        _openFreePath(10);
        Netlist.Chip memory chip = _allOnes(1, 1);
        uint256 chipsBefore = circuits.nextId();

        Fab.Design memory naming = _design(VICTIM_KEY, Course.NOT, chip, 0);
        bytes memory reason = _sponsorRefused(relay, naming, _signature(RELAY_KEY, naming), chip.nl);
        assertEq(reason, abi.encodeWithSelector(Fab.WrongSigner.selector, relay), "the relay signed for a learner");

        reason = _sponsorRefused(relay, naming, _signature(ATTACKER_KEY, naming), chip.nl);
        assertEq(reason, abi.encodeWithSelector(Fab.WrongSigner.selector, attacker), "a stranger signed for a learner");

        Fab.Design memory mine = _design(ATTACKER_KEY, Course.NOT, chip, 0);
        bytes memory mineSig = _signature(ATTACKER_KEY, mine);
        mine.learner = victim;
        reason = _sponsorRefused(relay, mine, mineSig, chip.nl);
        assertEq(_selector(reason), Fab.WrongSigner.selector, "a signed design was re-addressed");

        _noTryWasSpent(victim);
        assertEq(circuits.nextId(), chipsBefore, "a chip was made");
    }

    /// Contract wallets cannot use the free path: the Fab takes only a plain signature, so no code
    /// of the learner's ever runs. A design naming a contract wallet, signed by its owner, is the
    /// owner's signature and not the wallet's.
    function test_Free_AContractWalletCannotBeNamedAsLearner() public {
        _openFreePath(10);
        ContractWallet wallet = new ContractWallet(attacker);
        Netlist.Chip memory chip = Chips.notGate();
        Fab.Design memory design = _design(ATTACKER_KEY, Course.NOT, chip, 0);
        design.learner = address(wallet);
        bytes memory reason = _sponsorRefused(relay, design, _signature(ATTACKER_KEY, design), chip.nl);
        assertEq(reason, abi.encodeWithSelector(Fab.WrongSigner.selector, attacker), "a contract wallet was taken as a learner");
    }

    // ---------------------------------------------------------------- tries and caps (S2, S7, R4)

    /// S7: three free tries per learner per lesson on the live Fab, none after a pass, and a learner
    /// with no coin pays nothing for any of them.
    function test_Free_ThreeTriesThenNoneAndNoneAfterAPass() public {
        _openFreePath(20);
        assertEq(attacker.balance, 0, "the learner holds no coin");
        for (uint256 i = 0; i < 3; ++i) {
            uint256 id = _sponsor(ATTACKER_KEY, Course.NOT, _allOnes(1, 1));
            assertEq(uint8(_status(id)), uint8(Grader.Status.Failed), "a wrong free chip is made, paid for and failed");
        }
        assertEq(fab.freeTriesLeft(attacker, Course.NOT), 0, "no tries left");
        Netlist.Chip memory chip = Chips.notGate();
        (Fab.Design memory design, bytes memory signature) = _sign(ATTACKER_KEY, Course.NOT, chip);
        bytes memory reason = _sponsorRefused(relay, design, signature, chip.nl);
        assertEq(reason, abi.encodeWithSelector(Fab.NoFreeTriesLeft.selector, Course.NOT), "a fourth free try");

        uint256 passed = _sponsor(VICTIM_KEY, Course.NOT, Chips.notGate());
        assertEq(grader.passedBy(passed), victim, "a correct free chip passes at once");
        assertEq(fab.freeTriesLeft(victim, Course.NOT), 0, "no free tries for a lesson already passed");
        (design, signature) = _sign(VICTIM_KEY, Course.NOT, chip);
        reason = _sponsorRefused(relay, design, signature, chip.nl);
        assertEq(reason, abi.encodeWithSelector(Fab.AlreadyPassed.selector, Course.NOT), "a free chip for a lesson already passed");
        assertEq(attacker.balance + victim.balance, 0, "a free learner was charged");
    }

    /// The free float is spent from the float only: with income in the Fab and an empty OKB float,
    /// a free chip is refused.
    function test_Free_IncomeIsNeverSpentOnFreeChips() public {
        _openFreePath(10);
        _pay(victim, Course.NOT, Chips.notGate());
        uint256 okbFloat = fab.okbFloat();
        vm.prank(operator);
        fab.withdrawFloat(okbFloat, 0);
        assertGt(fab.okbIncome(), tapeoutFee, "income that could have paid the fee");

        Netlist.Chip memory chip = Chips.notGate();
        (Fab.Design memory design, bytes memory signature) = _sign(ATTACKER_KEY, Course.NOT, chip);
        bytes memory reason = _sponsorRefused(relay, design, signature, chip.nl);
        assertEq(reason, abi.encodeWithSelector(Fab.OkbFloatTooLow.selector, tapeoutFee, 0), "income paid for a free chip");
    }

    /// R4 and S2, carried out: whoever holds the relay key needs no learner at all. They make up
    /// wallets, sign for them, and take free chips until the day's cap, here 5. That is all the key
    /// can do: it cannot grade, withdraw, or change a setting. The cap is per UTC day, so a thief
    /// who starts just before midnight gets two days' caps within minutes.
    function test_Documented_StolenRelayKey_CostsOneDailyCapPerDayAndNothingElse() public {
        _openFreePath(5);
        vm.warp((block.timestamp / 1 days + 1) * 1 days - 60);
        uint256 okbFloat = fab.okbFloat();
        uint256 bemFloat = bem.balanceOf(address(fab));
        Netlist.Chip memory chip = Chips.notGate();

        uint256 made;
        for (uint256 day = 0; day < 2; ++day) {
            for (uint256 i = 0; i < 5; ++i) {
                _sponsor(uint256(keccak256(abi.encode("made-up wallet", day, i))), Course.NOT, chip);
                ++made;
            }
            uint256 extra = uint256(keccak256(abi.encode("one too many", day)));
            (Fab.Design memory design, bytes memory signature) = _sign(extra, Course.NOT, chip);
            bytes memory reason = _sponsorRefused(relay, design, signature, chip.nl);
            assertEq(_selector(reason), Fab.DailyFreeCapReached.selector, "the daily cap did not hold");
            vm.warp(block.timestamp + 120);
        }
        assertEq(made, 10, "two days' caps, taken two minutes apart across midnight");
        assertEq(okbFloat - fab.okbFloat(), made * tapeoutFee, "OKB float lost");
        assertEq(bemFloat - bem.balanceOf(address(fab)), made * (parts.protocolFee() + parts.mintPrice()), "BEM float lost");
        console.log("float lost to a stolen relay key per day at a cap of 5: OKB wei", 5 * tapeoutFee);
        console.log("  and BEM base units", 5 * (parts.protocolFee() + parts.mintPrice()));

        vm.startPrank(relay);
        vm.expectRevert(Grader.OnlyFab.selector);
        grader.submit(19, chip.nl);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, relay));
        fab.withdrawFloat(1, 1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, relay));
        fab.withdrawIncome(0);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, relay));
        fab.setDailyFreeCap(1000);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, relay));
        fab.setFree(4, true);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, relay));
        fab.setRelay(relay);
        vm.stopPrank();
    }

    /// Named in the threat model's non-goals as abuse that is limited, not prevented: once made-up
    /// wallets have used the day's cap, a real learner is turned away until the next UTC day.
    function test_Documented_ASpentDailyCapTurnsRealLearnersAwayUntilTomorrow() public {
        _openFreePath(3);
        Netlist.Chip memory chip = Chips.notGate();
        for (uint256 i = 0; i < 3; ++i) {
            _sponsor(uint256(keccak256(abi.encode("sybil", i))), Course.NOT, chip);
        }
        (Fab.Design memory design, bytes memory signature) = _sign(VICTIM_KEY, Course.NOT, chip);
        bytes memory reason = _sponsorRefused(relay, design, signature, chip.nl);
        assertEq(_selector(reason), Fab.DailyFreeCapReached.selector, "the cap let a fourth chip through");

        vm.warp((block.timestamp / 1 days + 1) * 1 days);
        design.deadline = block.timestamp + 1 hours;
        signature = _signature(VICTIM_KEY, design);
        vm.prank(relay);
        uint256 id = fab.tapeOutSponsored(design, signature, chip.nl);
        assertEq(grader.passedBy(id), victim, "served again the next day");
    }
}
