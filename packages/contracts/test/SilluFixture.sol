// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SilluTreasury} from "../src/SilluTreasury.sol";
import {ICircuitFactory, ITransistors} from "../src/interfaces/ITapeOut.sol";

/// Shared setup for the fork suites: a fork of X Layer mainnet, the live TapeOut factory, and the two
/// moves every suite needs, deploying a treasury and buying parts with BEM.
abstract contract SilluFixture is Test {
    ICircuitFactory internal constant FACTORY = ICircuitFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    /// Far above all BEM in existence at one base unit per part, so the supply cannot be bought out.
    uint256 internal constant SUPPLY = 1e24;
    uint256 internal constant MINT_PRICE = 1;
    bytes internal constant NOT_GATE = hex"00000002000002";

    IERC20 internal bem;

    function _fork() internal {
        vm.createSelectFork(vm.envOr("XLAYER_RPC_URL", string("https://xlayerrpc.okx.com")));
        bem = IERC20(FACTORY.bem());
    }

    function _newTreasury(address payout_, uint256 supply_, uint256 mintPrice_) internal returns (SilluTreasury) {
        return new SilluTreasury(FACTORY, payout_, "Sillu", "SILLU", "test", supply_, mintPrice_);
    }

    function _deployTreasury(address payout_, uint256 supply_, uint256 mintPrice_) internal returns (SilluTreasury t) {
        t = _newTreasury(payout_, supply_, mintPrice_);
        uint256 fee = FACTORY.deployFee();
        deal(address(bem), address(this), bem.balanceOf(address(this)) + fee);
        bem.approve(address(t), fee);
        t.createProcessor();
    }

    function _deployTreasury(address payout_) internal returns (SilluTreasury) {
        return _deployTreasury(payout_, SUPPLY, MINT_PRICE);
    }

    function _buyParts(address buyer, ITransistors parts, uint256 id, uint256 amount) internal returns (uint256 cost) {
        cost = parts.mintPrice() * amount + parts.protocolFee();
        deal(address(bem), buyer, bem.balanceOf(buyer) + cost);
        vm.startPrank(buyer);
        bem.approve(address(parts), cost);
        parts.mint(id, amount);
        vm.stopPrank();
    }
}
