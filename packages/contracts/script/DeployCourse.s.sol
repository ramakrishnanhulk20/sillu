// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {CourseDeployer} from "./CourseDeployer.sol";
import {Course} from "./course/Course.sol";
import {Netlist} from "./course/Netlist.sol";
import {LessonBook} from "../src/LessonBook.sol";
import {ICircuits, ITransistors} from "../src/interfaces/ITapeOut.sol";

/// @title DeployCourse
/// @notice Puts the LessonBook, Credential, Grader and Fab on chain, adds the 16 lessons, marks the
///         first three free, sets the BEM ceiling per chip and fills the Fab's BEM float with exactly
///         what the 16 reference chips will burn. Writes deployments/course-<chain id>.json for
///         SeedCourse and HandOverCourse.
/// @dev Reads PRIVATE_KEY and PAYOUT_ADDRESS. No lesson goes on sale and the free path stays shut (no
///      relay, a daily cap of zero) until the operator opens them. Before sending anything it checks
///      that the deployer can pay for the whole course, deploy and seed together, so a short wallet
///      fails with a clear message and spends nothing. On X Layer mainnet it runs only with
///      SILLU_MAINNET=true.
contract DeployCourse is Script, CourseDeployer {
    using SafeERC20 for IERC20;

    /// The Sillu processor's circuits contract on X Layer.
    ICircuits internal constant CIRCUITS = ICircuits(0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4);
    uint256 internal constant XLAYER_MAINNET = 196;
    uint256 internal constant FREE_TRIES_PER_LESSON = 3;
    uint256 internal constant FREE_LESSONS = 3;
    /// Gas for the whole course, deploy, seed and hand-over, at the 0.04 gwei fee ceiling the run is
    /// sent with, plus a quarter. A fork rehearsal of the final code on 15 Nov 2026 measured
    /// 93,549,391 gas over 78 transactions: 93,549,391 x 0.04 gwei x 1.25 = 93,549,391 x 50,000,000
    /// wei = 4,677,469,550,000,000 wei, about 0.00468 OKB. Override with GAS_RESERVE.
    uint256 internal constant DEFAULT_GAS_RESERVE = 4_677_469_550_000_000;

    error NotEnoughBem(uint256 have, uint256 need);
    error NotEnoughNativeCoin(uint256 have, uint256 need);

    struct Plan {
        address deployer;
        address payout;
        IERC20 bem;
        uint256 bemNeeded;
        uint256 bemCeiling;
        uint256 firstCircuitId;
    }

    /// @notice Deploys and fills the course, then records every address.
    /// @dev Reverts with NotEnoughBem or NotEnoughNativeCoin before any broadcast when the deployer is
    ///      short, and on chain 196 unless SILLU_MAINNET=true.
    function run() external {
        uint256 key = vm.envUint("PRIVATE_KEY");
        Plan memory p;
        p.deployer = vm.addr(key);
        p.payout = vm.envAddress("PAYOUT_ADDRESS");
        if (block.chainid == XLAYER_MAINNET) {
            require(vm.envOr("SILLU_MAINNET", false), "X Layer mainnet needs SILLU_MAINNET=true");
        }

        ITransistors parts = ITransistors(CIRCUITS.transistors());
        p.bem = IERC20(parts.BEM());
        p.bemNeeded = _bemNeeded(parts);
        p.bemCeiling = _bemCeiling(parts);
        p.firstCircuitId = CIRCUITS.nextId() + 1;
        _preflight(p);

        vm.startBroadcast(key);
        // The four creates must be the deployer's next four transactions: their addresses are
        // predicted from its nonce.
        Deployed memory d = _deployCourse(p.deployer, CIRCUITS, p.payout, p.deployer, FREE_TRIES_PER_LESSON);
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            (LessonBook.Lesson memory spec, bytes memory tests) = Course.lesson(k);
            d.book.addLesson(Course.name(k), spec, tests, Course.requiredLessons(k));
        }
        for (uint256 k = 1; k <= FREE_LESSONS; ++k) {
            d.fab.setFree(k, true);
        }
        d.fab.setMaxBemPerChip(p.bemCeiling);
        uint256 held = p.bem.balanceOf(address(d.fab));
        if (held < p.bemNeeded) p.bem.safeTransfer(address(d.fab), p.bemNeeded - held);
        vm.stopBroadcast();

        _record(p, d);
    }

    /// What the Fab will pay TapeOut in BEM for the 16 reference chips, worked out the way the Fab
    /// prices a purchase. The reused chip ids are left at zero: an id changes no part count.
    function _bemNeeded(ITransistors parts) internal view returns (uint256 need) {
        uint256 mintPrice = parts.mintPrice();
        uint256 protocolFee = parts.protocolFee();
        uint256[17] memory ids;
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            Netlist.Chip memory chip = Course.referenceChip(k, address(CIRCUITS), ids);
            uint256 purchases = (chip.nands > 0 ? 1 : 0) + (chip.latches > 0 ? 1 : 0);
            need += mintPrice * (uint256(chip.nands) + chip.latches) + protocolFee * purchases;
        }
    }

    /// The dearest chip any lesson allows: both kinds of part bought, up to the largest part limit.
    function _bemCeiling(ITransistors parts) internal view returns (uint256) {
        uint256 most;
        for (uint256 k = 1; k <= Course.LESSONS; ++k) {
            (LessonBook.Lesson memory spec,) = Course.lesson(k);
            if (spec.maxParts > most) most = spec.maxParts;
        }
        return 2 * parts.protocolFee() + parts.mintPrice() * most;
    }

    function _preflight(Plan memory p) internal view {
        uint256 gasReserve = vm.envOr("GAS_RESERVE", DEFAULT_GAS_RESERVE);
        uint256 nativeNeeded = Course.LESSONS * CIRCUITS.TAPEOUT_FEE() + gasReserve;
        uint256 bemHeld = p.bem.balanceOf(p.deployer);
        console.log("chain id        ", block.chainid);
        console.log("deployer        ", p.deployer);
        console.log("payout          ", p.payout);
        console.log("BEM needed / held (base units)", p.bemNeeded, bemHeld);
        console.log("native coin needed / held (wei)", nativeNeeded, p.deployer.balance);
        if (bemHeld < p.bemNeeded) revert NotEnoughBem(bemHeld, p.bemNeeded);
        if (p.deployer.balance < nativeNeeded) revert NotEnoughNativeCoin(p.deployer.balance, nativeNeeded);
    }

    function _record(Plan memory p, Deployed memory d) internal {
        string memory o = "course";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeAddress(o, "deployer", p.deployer);
        vm.serializeAddress(o, "operator", p.deployer);
        vm.serializeAddress(o, "payout", p.payout);
        vm.serializeAddress(o, "circuits", address(CIRCUITS));
        vm.serializeAddress(o, "book", address(d.book));
        vm.serializeAddress(o, "credential", address(d.credential));
        vm.serializeAddress(o, "grader", address(d.grader));
        vm.serializeAddress(o, "fab", address(d.fab));
        vm.serializeUint(o, "freeTriesPerLesson", FREE_TRIES_PER_LESSON);
        vm.serializeUint(o, "bemCeiling", p.bemCeiling);
        vm.serializeUint(o, "bemNeeded", p.bemNeeded);
        vm.serializeUint(o, "firstCircuitId", p.firstCircuitId);
        // The head block when the script ran, at or before the first deploy transaction, so a log scan
        // from here sees every event.
        string memory json = vm.serializeUint(o, "deployBlock", block.number);
        vm.writeJson(json, string.concat(vm.projectRoot(), "/deployments/course-", vm.toString(block.chainid), ".json"));

        console.log("chainId           ", block.chainid);
        console.log("deployer          ", p.deployer);
        console.log("operator          ", p.deployer);
        console.log("payout            ", p.payout);
        console.log("circuits          ", address(CIRCUITS));
        console.log("book              ", address(d.book));
        console.log("credential        ", address(d.credential));
        console.log("grader            ", address(d.grader));
        console.log("fab               ", address(d.fab));
        console.log("freeTriesPerLesson", FREE_TRIES_PER_LESSON);
        console.log("bemCeiling        ", p.bemCeiling);
        console.log("bemNeeded         ", p.bemNeeded);
        console.log("firstCircuitId    ", p.firstCircuitId);
        console.log("deployBlock       ", block.number);
    }
}
