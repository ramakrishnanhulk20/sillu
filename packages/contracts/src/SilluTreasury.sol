// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ICircuitFactory, ICircuits, ITransistors} from "./interfaces/ITapeOut.sol";

/// @title SilluTreasury
/// @notice Creates Sillu's TapeOut processor and stays its creator for good. Every unit of part income the
///         processor earns can only ever reach one payout address, fixed at deploy.
/// @dev TapeOut's factory makes the caller of createCPU the processor's creator, with no way to change it
///      later, and credits the creator the part price for every part sold. If a server key called createCPU,
///      that key would own the income for good, which threat model invariant M5 forbids. This contract is
///      the caller instead. It has no owner and no admin function, so nobody, the deployer included, can
///      redirect the income or change the processor's terms. It also outlives any other Sillu contract:
///      those can be replaced, while the processor and its creator cannot.
///
///      The part price must be above zero. On TapeOut a purchase of any size carries one flat protocol fee,
///      so at a price of zero a stranger could mint the processor's whole supply for that one fee, and the
///      supply never comes back: no part could be bought again and every lesson would stop for good. With
///      a price of one base unit and a supply far above all BEM that exists, buying it out costs more BEM
///      than there is, and whatever an attacker does pay lands at the payout address.
contract SilluTreasury is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice The TapeOut factory the processor is created through.
    ICircuitFactory public immutable factory;
    /// @notice The BEM token the processor's parts are priced in.
    IERC20 public immutable bem;
    /// @notice The only address income can ever be sent to.
    address public immutable payout;
    /// @notice The most parts the processor can ever mint.
    uint256 public immutable supply;
    /// @notice The price of one part, in BEM base units.
    uint256 public immutable mintPrice;
    /// @notice The processor's name, stored by TapeOut as free text.
    string public name;
    /// @notice The processor's symbol, stored by TapeOut as free text.
    string public symbol;
    /// @notice The processor's description, stored by TapeOut as free text.
    string public story;
    /// @notice The processor's parts contract, whose creator is this contract. Zero until createProcessor.
    ITransistors public transistors;
    /// @notice The processor's circuits contract, its identity on TapeOut. Zero until createProcessor.
    ICircuits public circuits;

    /// @notice Emitted once, when the processor is created.
    /// @param circuits The processor's circuits contract.
    /// @param transistors The processor's parts contract.
    /// @param supply The most parts the processor can ever mint.
    /// @param mintPrice The price of one part, in BEM base units.
    event ProcessorCreated(address indexed circuits, address indexed transistors, uint256 supply, uint256 mintPrice);
    /// @notice Emitted every time part income is sent to the payout address.
    /// @param payout The payout address.
    /// @param amount The BEM sent, in base units.
    event IncomeForwarded(address indexed payout, uint256 amount);
    /// @notice Emitted when a token is swept to the payout address.
    /// @param token The token swept.
    /// @param payout The payout address.
    /// @param amount The amount sent.
    event Rescued(address indexed token, address indexed payout, uint256 amount);

    /// @notice The factory, its BEM token or the payout address was zero.
    error ZeroAddress();
    /// @notice The part price given to the constructor was zero, which would let anyone exhaust the supply.
    error ZeroMintPrice();
    /// @notice createProcessor was called a second time.
    error ProcessorAlreadyCreated();
    /// @notice The processor does not exist yet.
    error ProcessorNotCreated();
    /// @notice The factory returned a processor that does not match what was asked for.
    error ProcessorMismatch();
    /// @notice There was nothing to send.
    error NothingToForward();

    /// @notice Fixes the processor's terms and the payout address. The processor itself is created by
    ///         createProcessor, because the factory takes its fee in BEM through an allowance, and an
    ///         allowance can only name this contract once it has an address.
    /// @dev Reverts ZeroAddress or ZeroMintPrice.
    /// @param factory_ The TapeOut factory.
    /// @param payout_ The address that receives all part income, for good.
    /// @param name_ The processor's name.
    /// @param symbol_ The processor's symbol.
    /// @param story_ The processor's description.
    /// @param supply_ The most parts the processor can ever mint.
    /// @param mintPrice_ The price of one part in BEM base units, at least 1.
    constructor(
        ICircuitFactory factory_,
        address payout_,
        string memory name_,
        string memory symbol_,
        string memory story_,
        uint256 supply_,
        uint256 mintPrice_
    ) {
        if (address(factory_) == address(0) || payout_ == address(0)) revert ZeroAddress();
        if (mintPrice_ == 0) revert ZeroMintPrice();
        IERC20 bem_ = IERC20(factory_.bem());
        if (address(bem_) == address(0)) revert ZeroAddress();

        factory = factory_;
        bem = bem_;
        payout = payout_;
        supply = supply_;
        mintPrice = mintPrice_;
        name = name_;
        symbol = symbol_;
        story = story_;
    }

    /// @notice Creates the Sillu processor, once, with this contract as its creator and the terms fixed at
    ///         deploy. Anyone may call it; the caller pays the factory's deploy fee in BEM and gains nothing.
    /// @dev The caller must first approve this contract for factory.deployFee() of BEM. Exactly that is
    ///      pulled and handed to the factory, and no allowance is left behind. Reverts
    ///      ProcessorAlreadyCreated on a second call, and ProcessorMismatch when the processor the factory
    ///      returns is not registered, not created by this contract, or differs from the terms: the
    ///      factory's code is not published, so its result is checked instead of trusted. A failed call
    ///      changes nothing and can be tried again. Emits ProcessorCreated.
    function createProcessor() external nonReentrant {
        if (address(circuits) != address(0)) revert ProcessorAlreadyCreated();

        uint256 fee = factory.deployFee();
        bem.safeTransferFrom(msg.sender, address(this), fee);
        bem.forceApprove(address(factory), fee);
        // `circuits` can only be written after this call, because the call is what produces it. The
        // reentrancy guard covers every state-changing function here, so the factory cannot get back in.
        // forge-lint: disable-next-line(reentrancy-no-eth)
        (address transistorsAddr, address circuitsAddr) = factory.createCPU(name, symbol, story, supply, mintPrice);
        bem.forceApprove(address(factory), 0);

        ITransistors parts = ITransistors(transistorsAddr);
        if (
            circuitsAddr == address(0) || !factory.isCPU(circuitsAddr) || parts.creator() != address(this)
                || parts.BEM() != address(bem) || parts.circuits() != circuitsAddr || parts.mintPrice() != mintPrice
                || parts.supplyCap() != supply
        ) revert ProcessorMismatch();

        transistors = parts;
        circuits = ICircuits(circuitsAddr);
        // forge-lint: disable-next-line(reentrancy-events)
        emit ProcessorCreated(circuitsAddr, transistorsAddr, supply, mintPrice);
    }

    /// @notice Pulls this contract's part income out of the processor and sends all BEM held here to the
    ///         payout address. Anyone may call it, because the destination is fixed.
    /// @dev Reverts ProcessorNotCreated before createProcessor, and NothingToForward when there is no BEM
    ///      to send. BEM sent here directly, by mistake or on purpose, goes to the payout address with the
    ///      income. Emits IncomeForwarded.
    /// @return amount The BEM sent to the payout address, in base units.
    function withdrawIncome() external nonReentrant returns (uint256 amount) {
        ITransistors parts = transistors;
        if (address(parts) == address(0)) revert ProcessorNotCreated();

        if (parts.owed(address(this)) > 0) parts.withdraw();
        amount = bem.balanceOf(address(this));
        if (amount == 0) revert NothingToForward();

        // The amount is only known after the processor pays out, so the event cannot come first.
        // forge-lint: disable-next-line(reentrancy-events)
        emit IncomeForwarded(payout, amount);
        bem.safeTransfer(payout, amount);
    }

    /// @notice Sends this contract's whole balance of any ERC-20 token to the payout address. Anyone may
    ///         call it, because the destination is fixed.
    /// @dev Exists so a token sent here by mistake is not lost. It does not cover the native coin, which
    ///      this contract refuses, or NFTs. Reverts NothingToForward at a zero balance. Emits Rescued.
    /// @param token The token to sweep.
    /// @return amount The amount sent to the payout address.
    function rescue(IERC20 token) external nonReentrant returns (uint256 amount) {
        amount = token.balanceOf(address(this));
        if (amount == 0) revert NothingToForward();

        emit Rescued(address(token), payout, amount);
        token.safeTransfer(payout, amount);
    }
}
