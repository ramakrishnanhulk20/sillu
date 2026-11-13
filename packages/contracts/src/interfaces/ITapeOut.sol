// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

/// @title ICircuitFactory
/// @notice The part of TapeOut's processor factory Sillu uses, as the factory behind
///         0x1f09DAeFA827f02CBb40967cc91b259763760761 on X Layer behaves since its upgrade of
///         8 November 2026, when new processors moved from the native coin to BEM.
/// @dev The upgraded implementation's source was not published when this was written, so every
///      statement here is pinned by test/TapeOutUpstream.fork.t.sol instead of by reading code.
interface ICircuitFactory {
    /// @notice Emitted when a new processor is created.
    /// @param circuits The processor's circuits contract.
    /// @param transistors The processor's parts contract.
    /// @param creator The caller of createCPU, credited all part income.
    /// @param name The processor's name.
    /// @param supply The most parts the processor can ever mint.
    /// @param mintPrice The price of one part, in BEM base units.
    event CPUCreated(
        address indexed circuits,
        address indexed transistors,
        address indexed creator,
        string name,
        uint256 supply,
        uint256 mintPrice
    );

    /// @notice Creates a processor. The caller becomes its creator for good and is credited all part income.
    /// @dev Takes deployFee() of BEM from the caller through an allowance, so it reverts without one. It
    ///      accepts no native coin. A mint price of zero is accepted.
    /// @param name The processor's name, stored as free text.
    /// @param symbol The processor's symbol, stored as free text.
    /// @param story The processor's description, stored as free text.
    /// @param transistorSupply The most parts the processor can ever mint.
    /// @param mintPrice The price of one part, in BEM base units, fixed for good.
    /// @return transistorsAddr The processor's ERC-1155 parts contract.
    /// @return circuitsAddr The processor's ERC-721 circuits contract, which is the processor's identity.
    function createCPU(
        string calldata name,
        string calldata symbol,
        string calldata story,
        uint256 transistorSupply,
        uint256 mintPrice
    ) external returns (address transistorsAddr, address circuitsAddr);

    /// @notice The BEM token every fee on a new processor is paid in.
    /// @return The BEM token address.
    function bem() external view returns (address);

    /// @notice The fee to create a processor. The factory owner can change it within a cap.
    /// @return The fee in BEM base units.
    function deployFee() external view returns (uint256);

    /// @notice The protocol fee charged once per parts purchase on processors created from now on.
    /// @return The fee in BEM base units.
    function protocolFee() external view returns (uint256);

    /// @notice Whether an address is a circuits contract this factory created.
    /// @param circuits The address to check.
    /// @return True when the factory created it.
    function isCPU(address circuits) external view returns (bool);

    /// @notice The number of processors created so far.
    /// @return The count.
    function cpuCount() external view returns (uint256);

    /// @notice The circuits contract of one processor.
    /// @param i The processor's number, in creation order from 0.
    /// @return The circuits contract address.
    function cpuAt(uint256 i) external view returns (address);
}

/// @title ITransistors
/// @notice A BEM-priced processor's parts contract (ERC-1155, id 0 is NAND and id 1 is LATCH).
/// @dev Pinned by test/TapeOutUpstream.fork.t.sol; see ICircuitFactory.
interface ITransistors {
    /// @notice The token id of a NAND part.
    /// @return The id, 0.
    function NAND() external view returns (uint256);

    /// @notice The token id of a LATCH part.
    /// @return The id, 1.
    function LATCH() external view returns (uint256);

    /// @notice The BEM token parts are paid in.
    /// @return The BEM token address.
    function BEM() external view returns (address);

    /// @notice Mints parts to the caller.
    /// @dev Takes mintPrice() * amount + protocolFee() of BEM from the caller through an allowance, with
    ///      the protocol fee charged once per call whatever the amount. Credits mintPrice() * amount to the
    ///      creator in a pull ledger. Reverts once minted() would pass supplyCap(). Calls the caller's
    ///      onERC1155Received hook when the caller is a contract, and reverts if it has none.
    /// @param id NAND() or LATCH().
    /// @param amount How many parts to mint.
    function mint(uint256 id, uint256 amount) external;

    /// @notice Sends the caller everything the pull ledger owes it, in BEM.
    function withdraw() external;

    /// @notice What the pull ledger owes an account.
    /// @param account The account to look up.
    /// @return The amount in BEM base units.
    function owed(address account) external view returns (uint256);

    /// @notice The price of one part, fixed at creation.
    /// @return The price in BEM base units.
    function mintPrice() external view returns (uint256);

    /// @notice The protocol fee per parts purchase, fixed at creation.
    /// @return The fee in BEM base units.
    function protocolFee() external view returns (uint256);

    /// @notice The processor's creator, fixed at creation, who is credited all part income.
    /// @return The creator's address.
    function creator() external view returns (address);

    /// @notice The paired circuits contract, the only address allowed to burn parts.
    /// @return The circuits contract address.
    function circuits() external view returns (address);

    /// @notice The most parts this processor can ever mint.
    /// @return The cap.
    function supplyCap() external view returns (uint256);

    /// @notice Parts minted so far. Burning does not lower it.
    /// @return The running total.
    function minted() external view returns (uint256);

    /// @notice How many parts of one type an account holds.
    /// @param account The holder.
    /// @param id NAND() or LATCH().
    /// @return The balance.
    function balanceOf(address account, uint256 id) external view returns (uint256);
}

/// @title ICircuits
/// @notice A processor's circuits contract (ERC-721). Copied from the verified Circuits implementation
///         0x977f217887E085D298Cb3819cDAD5A0ee35F29B2 on X Layer, which the 8 November upgrade left unchanged.
interface ICircuits {
    /// @notice Emitted when a circuit is taped out.
    /// @param circuitId The new circuit's id.
    /// @param author The caller of tapeout.
    /// @param gateCount The circuit's gates, counted through REF.
    /// @param nState The circuit's state bits, counted through REF.
    event TapedOut(uint256 indexed circuitId, address indexed author, uint32 gateCount, uint32 nState);

    /// @notice Stores a netlist for good and mints its circuit NFT to the caller.
    /// @dev Requires msg.value == TAPEOUT_FEE() exactly, in the native coin. Burns the caller's top-level
    ///      NAND and LATCH parts (parts reached through REF are not burned again). The new id is ++nextId.
    /// @param nl The netlist bytes.
    /// @param nIn The number of input pins.
    /// @param nOut The number of output pins.
    /// @return circuitId The id of the new circuit.
    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external payable returns (uint256 circuitId);

    /// @notice Runs one beat of a circuit with no state. Reverts "has latch: use step" when the circuit has state.
    /// @param circuitId The circuit to run.
    /// @param inputs Input bits, least significant bit first.
    /// @return outputs Output bits, least significant bit first, ceil(nOut / 8) bytes.
    function eval(uint256 circuitId, bytes calldata inputs) external view returns (bytes memory outputs);

    /// @notice Runs one beat of a circuit with caller-supplied state.
    /// @param circuitId The circuit to run.
    /// @param state The state bits going in.
    /// @param inputs Input bits, least significant bit first.
    /// @return newState The state bits coming out.
    /// @return outputs Output bits, least significant bit first.
    function step(uint256 circuitId, bytes calldata state, bytes calldata inputs)
        external
        view
        returns (bytes memory newState, bytes memory outputs);

    /// @notice A circuit's size.
    /// @param circuitId The circuit to describe.
    /// @return nIn Input pins.
    /// @return nOut Output pins.
    /// @return nState State bits, counted through REF.
    /// @return gateCount Gates, counted through REF.
    function circuitInfo(uint256 circuitId)
        external
        view
        returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount);

    /// @notice The netlist bytes exactly as taped out.
    /// @param circuitId The circuit to read.
    /// @return The netlist.
    function netlist(uint256 circuitId) external view returns (bytes memory);

    /// @notice The id of the most recent circuit on this processor, because tapeout assigns ++nextId.
    /// @return The last id issued, 0 before the first tapeout.
    function nextId() external view returns (uint256);

    /// @notice The exact fee every tapeout must carry.
    /// @return The fee in wei of the native coin.
    function TAPEOUT_FEE() external view returns (uint256);

    /// @notice The paired parts contract.
    /// @return The parts contract address.
    function transistors() external view returns (address);

    /// @notice The current holder of a circuit NFT.
    /// @param tokenId The circuit id.
    /// @return The holder's address.
    function ownerOf(uint256 tokenId) external view returns (address);

    /// @notice Moves a circuit NFT (ERC-721). Calls no receiver hook on the new holder.
    /// @dev Reverts unless the caller holds the circuit or is approved for it.
    /// @param from The current holder.
    /// @param to The new holder.
    /// @param tokenId The circuit id.
    function transferFrom(address from, address to, uint256 tokenId) external;
}
