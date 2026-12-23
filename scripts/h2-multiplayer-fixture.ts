// Browser test only. The real room engine runs against an in-memory fixture;
// never connect the visual smoke test to a database or real customer account.
export {createWaitingRoom,joinWaitingRoom,leaveWaitingRoom,beginMultiplayer,actMultiplayer,multiplayerView} from "../server/h2MultiplayerRoom";
export {humanTrucoRules} from "../server/h2MultiplayerTruco";

export {humanTableRules} from "../server/h2MultiplayerTables";
export {dominoSides} from "../shared/h2PracticeGames";

export {sharedDrawRules,soloRouletteRules} from "../server/h2MultiplayerDraw";
