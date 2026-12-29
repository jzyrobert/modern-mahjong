import type { Honor } from '@mahjong/game-logic';
import type { QuickMatchErrorCode } from '../net/quick-match';
import { useGame } from '../state/game';
import { MATCH_MESSAGES, type MatchMessages } from './match';
import { REPLAY_MESSAGES, type ReplayMessages } from './replay';

/**
 * Lightweight, zero-dependency typed i18n module (`en`, `zh-HK`, `zh-Hans`)
 * plus Cantonese vs Mandarin claim terminology toggle.
 *
 * Defaults (`locale: 'en'`, `terminology: 'mandarin'`) preserve every
 * existing accessible name and E2E selector verbatim.
 */

export type Locale = 'en' | 'zh-HK' | 'zh-Hans';
export type Terminology = 'mandarin' | 'cantonese';

export const LOCALE_OPTIONS: ReadonlyArray<{ value: Locale; label: string }> = [
  { value: 'en', label: 'English' },
  { value: 'zh-HK', label: '繁體中文' },
  { value: 'zh-Hans', label: '简体中文' },
];

export const TERMINOLOGIES: readonly Terminology[] = ['mandarin', 'cantonese'];

export interface MessageCatalog {
  // Lobby & navigation
  back: string;
  matchTitle: string;
  pageNotFound: string;
  pageNotFoundHint: string;
  howToPlayGuide: string;
  scoringGuide: string;
  onlineMatch: string;
  onlineSubtitle: string;
  practiceVsBots: string;
  practiceSubtitle: string;
  tutorial: string;
  lanOffline: string;
  lanSubtitle: string;
  hostLeftNotice: string;
  replays: string;
  replaysSubtitle: string;
  joinMatch: string;
  createNewMatch: string;
  browseOpenLobbies: string;
  quickMatch: string;
  playVsBots: string;
  resumeMatch: string;
  joinLanMatch: string;
  hostLanMatch: string;
  openLibrary: string;
  matchCode: string;
  findingMatch: string;
  create: string;
  browse: string;
  inviteReady: (code: string) => string;
  inviteReadyShort: (code: string) => string;
  practiceIntro: string;
  threeBots: { lead: string; comma: string; and: string; end: string };
  vsBotsOffline: string;
  sameWifi: string;
  sameWifiNoAccounts: string;
  lanIntro: string;
  lanIntroGuest: string;
  lanOfflineHint: string;
  startingHost: string;
  lanNoAddress: string;
  lanStartFailed: (reason: string) => string;
  savedReplays: (replays: number) => string;
  appEyebrow: string;
  appTagline: string;
  displayName: string;
  editDisplayName: string;
  doneEditingName: string;
  edit: string;
  done: string;
  soundCredit: (site: string) => string;
  assetCredit: string;
  joinLanPick: string;
  joinLanPaste: string;
  hostUrl: string;
  nearbyHosts: string;
  scanningHosts: string;
  pickHost: (name: string) => string;
  settings: string;
  stats: string;
  tileReference: string;
  // Settings
  settingsTitle: string;
  sectionRenderer: string;
  sectionQuality: string;
  sectionFelt: string;
  sectionTileBack: string;
  sectionLanguage: string;
  sectionBehaviour: string;
  oneHandedPlay: string;
  oneHandedPlayHint: string;
  thumbSideLabels: Record<'off' | 'left' | 'right', string>;
  languageLabel: string;
  terminologyLabel: string;
  terminologyHint: string;
  soundEffects: string;
  soundEffectsHint: string;
  animations: string;
  animationsHint: string;
  discardHint: string;
  discardHintHint: string;
  confirmDiscard: string;
  confirmDiscardHint: string;
  tileAssist: string;
  tileAssistHint: string;
  autoRecordReplays: string;
  // Menu
  menuTitle: string;
  menuSettingsHint: string;
  menuGameLog: string;
  menuGameLogHint: string;
  menuTileReference: string;
  menuTileReferenceHint: string;
  menuScoringRules: string;
  menuScoringRulesHint: string;
  menuLeaveMatch: string;
  menuLeaveMatchHint: string;
  confirmLeaveMatchTitle: string;
  confirmLeaveMatchBody: string;
  confirmLeaveMatchStay: string;
  confirmLeaveMatchConfirm: string;
  // Result panel
  youWin: string;
  winsSuffix: string;
  drawnWallEmpty: string;
  startNextHand: string;
  viewBreakdown: string;
  // Personal stats
  personalStatsTitle: string;
  statsHands: string;
  statsWinRate: string;
  statsWins: string;
  statsDraws: string;
  statsStreak: string;
  statsHighestFaan: string;
  statsYakuCollection: string;
  statsReset: string;
  statsResetLabel: string;
  statsResetConfirm: string;
  statsSelfDraws: (wins: number) => string;
  statsBest: (streak: number) => string;
  statsAverage: (faan: string | number) => string;
  // Wave 6: Daily puzzle, Replay review, Tenpai preview, Podium, Extended yaku
  dailyPuzzle: string;
  dailyPuzzleSubtitle: string;
  bestDiscardChallenge: string;
  findWaitsChallenge: string;
  randomPractice: string;
  replayReview: string;
  guessMyMove: string;
  tenpaiPreviewTitle: string;
  matchSummaryTitle: string;
  extendedYakuLabel: string;
  extendedYakuHint: string;
  // Wave 7: Rule presets, Solo practice hints, Community replays, Full i18n polish
  practiceHints: string;
  practiceHintsHint: string;
  practiceHintTitle: string;
  dismiss: string;
  rulePresetsLabel: string;
  presetCasual: string;
  presetClassic3Faan: string;
  presetCompetitiveEast: string;
  presetFull4Wind: string;
  replaysTabLocal: string;
  replaysTabCommunity: string;
  replaysSortRecent: string;
  replaysSortViews: string;
  replaysCommunityEmpty: string;
  replaysCommunityOffline: string;
  replaysCommunitySubtitle: string;
  resetFilters: string;
  replaysFilterModeLabel: string;
  replaysFilterFaanLabel: string;
  replaysCommunitySearchPlaceholder: string;
  replaysViewsSuffix: string;
  puzzleBrand: string;
  puzzleClub: string;
  puzzleParlor: string;
  puzzleMaster: string;
  puzzleShare: string;
  puzzleShareManual: string;
  puzzleSweep: string;
  puzzleSolved: string;
  puzzleChallenges: string;
  puzzlePractice: string;
  puzzleUnranked: string;
  puzzleChooseChallenge: string;
  puzzleMode: string;
  puzzleDaily: string;
  puzzleTraining: string;
  puzzleStreak: string;
  puzzleBest: string;
  puzzleClose: string;
  puzzleMissed: string;
  puzzleOptimalCall: string;
  puzzleBestCall: string;
  puzzleDiscard: string;
  puzzleWait: string;
  puzzleHonors: string;
  puzzleLive: string;
  puzzleMin: string;
  puzzleWall: string;
  puzzleRound: string;
  puzzleSeat: string;
  puzzleSelected: string;
  puzzleNotSelected: string;
  puzzleTenpai: string;
  puzzleRetry: string;
  puzzleNextDaily: string;
  puzzleDiscardNote: string;
  puzzleClaimWin: string;
  puzzleClaimPass: string;
  puzzleClaimPassKong: string;
  puzzleClaimPeng: string;
  puzzleClaimChi: string;
  puzzleClaimGang: string;
  puzzleBestDiscardTitle: string;
  puzzleBestDiscardSubtitle: string;
  puzzleFindWaitsTitle: string;
  puzzleFindWaitsSubtitle: string;
  puzzleCheckWaits: string;
  puzzleNextRandom: string;
  puzzleBackToLobby: string;
  puzzleTodaySolved: string;
  reviewAccuracy: string;
  reviewKeyMoments: string;
  reviewNoMistakes: string;
  reviewHandHidden: string;
  reviewPractice: string;
  reviewHide: string;
  reviewNextDecision: string;
  tenpaiLiveTiles: string;
  tenpaiTableMin: string;
  tenpaiQualifies: string;
  tenpaiDead: string;
  podiumBackToTable: string;
  // Wave 8: Claim-or-Pass puzzles, All-Seats review, Rematch, Lobby filters
  claimOrPassChallenge: string;
  puzzleClaimOrPassTitle: string;
  puzzleClaimOrPassSubtitle: string;
  reviewAllSeats: string;
  podiumRematch: string;
  lobbyFilterOpenSeats: string;
  lobbyFilterAllFaan: string;
  lobbyFilterAllLengths: string;
  // Wave 9: Host moderation, Wait shapes, Keyboard shortcuts
  makeHost: string;
  kickedNotice: string;
  roomExpiredNotice: string;
  keyboardShortcuts: string;
  keyboardShortcutsHint: string;
  shortcutsMatchSection: string;
  shortcutsReplaySection: string;
  waitShapeLabel: string;
  // Joining & connection problems
  waitingForGame: string;
  connecting: string;
  connectingTo: string;
  reconnecting: string;
  connectionLost: string;
  reconnect: string;
  retryNow: string;
  tryAgain: string;
  playHere: string;
  refreshNow: string;
  backToMainMenu: string;
  noActiveMatch: string;
  noActiveMatchHint: string;
  serverUnreachable: string;
  serverUnreachableHint: string;
  joinRefused: string;
  refusedSuperseded: string;
  refusedSeatTaken: string;
  refusedRoomFull: string;
  refusedAuth: string;
  refusedMatchCode: string;
  refusedVersion: string;
  refusedOther: string;
  // Wave 10: Skill-targeted drills & Replay hand-efficiency benchmark
  skillDrillsMode: string;
  skillDrillsSolved: string;
  skillDrillsNext: string;
  skillDrillsOpponentTable: string;
  skillDrillsOpponentMelds: string;
  skillDrillsOpponentDiscards: string;
  reviewOpeningEfficiency: string;
  reviewAlreadyTenpai: string;
  reviewDrawsToTenpai: string;
  reviewWinInDraws: string;
  reviewTenpaiUnreached: string;
  // Wave 12: Remaining Wave 2-10 screen i18n polish
  browseRefresh: string;
  browseJoin: string;
  browseWatch: string;
  browseLengthEndless: string;
  browseLengthEast: string;
  browseLengthFull: string;
  browseIntro: string;
  browseUnreachable: string;
  browseUnreachableHint: string;
  browseLoading: string;
  browseEmpty: string;
  browseNoMatch: string;
  browseNoHost: string;
  browsePlaying: string;
  browseExtended: string;
  browseSeats: (room: { humans: number; bots: number; open: number; faanMin: number }) => string;
  podiumFullMatchComplete: string;
  podiumEastMatchComplete: string;
  podiumMatchSummary: string;
  statsSavedLocallyHint: string;
  statsConfirmErase: string;
  cancel: string;
  reset: string;
  tenpaiLeftSuffix: string;
  tenpaiFaanUnit: string;
  reviewGuessHint: string;
  reviewJumpToNextDecision: string;
  reviewJump: string;
  puzzleOpponentDiscarded: string;
  puzzleYourSets: string;
  puzzleTopCandidates: string;
  // Wave 13: Live Spectator DVR rewind controls
  dvrLive: string;
  dvrJumpToLive: string;
  dvrStepBack: string;
  dvrStepForward: string;
  // Wave 14: Replay Discard Danger Heatmap UI
  replayDangerMap: string;
  replayDangerCurrentDiscard: string;
  replayDangerHighRisk: string;
  replayDangerSafest: string;
  replayDangerNoThreats: string;
  replayDangerThreatsLabel: string;
  // Wave 15: Yaku coaching targets, Live lobby activity, /learn & /tiles i18n
  coachingAimPrefix: string;
  lobbyLiveOpen: string;
  lobbyLivePlaying: string;
  lobbyLiveWatching: string;
  learnBeginnerCourse: string;
  learnChapters: string;
  learnTiles: string;
  learnSummary: string;
  learnBack: string;
  learnContinue: string;
  learnFinish: string;
  learnContinueLabel: string;
  learnFinishLabel: string;
  learnPreviousStep: string;
  learnChapter: (chapter: number) => string;
  learnStep: (step: number, title: string, done: boolean) => string;
  learnSummaryStep: string;
  learnSummaryLabel: string;
  learnNextUnfinished: (title: string) => string;
  learnPairOf: (tile: string) => string;
  learnWaitShapes: readonly string[];
  learnHonorShort: Record<Honor, string>;
  learnCorrect: string;
  learnTryAgain: string;
  tilesLookup: string;
  tilesPocketCard: string;
  tilesAll: string;
  tilesPhysicalSummary: string;
  tilesFamilyMan: string;
  tilesFamilyPin: string;
  tilesFamilySou: string;
  tilesFamilyWinds: string;
  tilesFamilyDragons: string;
  // Wave 16: Multi-hand replay match breakdown
  reviewMatchBreakdown: string;
  reviewOverall: string;
  reviewAvgEfficiency: string;
  reviewBiggestTurningPoint: string;
  // Wave 17: Interactive Hand Calculator & Community Replay Filter Chips
  handCalculator: string;
  handCalculatorSubtitle: string;
  calcPresetsLabel: string;
  calcExampleWaiting: string;
  calcExampleDiscard: string;
  calcScoringOptions: string;
  calcJumpHand: string;
  resultLabel: string;
  calcJumpTiles: string;
  calcJumpRules: string;
  calcNotationLabel: string;
  calcNotationPlaceholder: string;
  calcCopyNotation: string;
  calcCopied: string;
  calcCopyFailed: string;
  calcCopyManualLabel: string;
  calcClear: string;
  calcHandLabel: string;
  calcEmptyHandHint: string;
  calcTooManyTiles: string;
  calcTapToRemoveHint: string;
  calcAddTile: (tile: string) => string;
  calcRemoveTile: (tile: string) => string;
  calcRemoveWinningTile: (tile: string) => string;
  calcSelfDraw: string;
  calcWinMethod: string;
  calcEmptyResult: string;
  calcRon: string;
  calcSeatWind: string;
  calcPrevailingWind: string;
  calcExtendedYaku: string;
  calcHkExponential: string;
  calcFaanMin: string;
  calcFaanCap: string;
  calcNoFaanCap: string;
  calcPaletteLabel: string;
  calcPaletteDisabledError: string;
  calcPaletteDisabledFull: string;
  calcModeWin: string;
  calcModeWaiting: string;
  calcModeDiscard: string;
  calcShantenLabel: string;
  calcTenpaiLabel: string;
  calcWaitsLabel: string;
  calcWaitShapeAlso: (shape: string) => string;
  calcBestDiscardsLabel: string;
  calcYakuTargetsLabel: string;
  calcMeetsMinFaan: string;
  calcBelowMinFaan: string;
  tenpaiSelfDrawOnly: string;
  tenpaiDiscardOnly: string;
  tenpaiRestricted: string;
  tenpaiMixedMethods: string;
  calcShapeWaits: string;
  calcWinningDraw: string;
  calcWinningDrawHint: string;
  calcPayoutLabel: string;
  calcNoWaitsHint: string;
  calcUkeireUnit: string;
  replaysFilterModeAll: string;
  replaysFilterModeOnline: string;
  replaysFilterModeSolo: string;
  replaysFilterModeLan: string;
  replaysFilterFaanAny: string;
  replaysFilterFaan3: string;
  replaysFilterFaan6: string;
  // Wave 18: Calculator deep-links, Open in Calculator bridge, Scoring Rules search
  calcCopyLink: string;
  calcLinkCopied: string;
  calcWinningTileBadge: string;
  openInCalculator: string;
  tryInCalculator: string;
  scoringSearchPlaceholder: string;
  scoringSearchEmpty: string;
  scoringClearSearch: string;
  scoringShowExtended: string;
  // Wave 19: Visual decomposition, Hand structure, Raw replay download, /tiles scoring search
  calcDecompositionTitle: string;
  calcGroupPair: string;
  calcSevenPairs: string;
  calcThirteenOrphans: string;
  calcStructureTitle: string;
  calcStructureGroups: string;
  calcStructurePairs: string;
  calcStructureTaatsu: string;
  calcStructureIsolated: string;
  replaysDownloadJson: string;
  tilesScoringSectionTitle: string;
  // Wave 20: Opponent tenpai pressure meters & local replay JSON file export
  replayOpponentPressure: string;
  replayTenpaiLikelihood: string;
  replaysDownloadFile: string;
  replayOptions: string;
  replayExport: string;
  replayShare: string;
  replayDelete: string;
  replaysSaveCopy: string;
  replaysDownloadedToast: string;
  // Wave 21: Side-by-side discard comparison & local .json replay file import
  compareWhyOptimalTitle: string;
  compareOptimalLabel: string;
  compareYourPickLabel: string;
  compareActualPlayLabel: string;
  compareShantenCol: string;
  compareUkeireCol: string;
  compareDangerCol: string;
  replaysImportJsonFile: string;
  // Wave 22: Chance to improvement probability & What-If discard explorer
  compareNextDrawLabel: string;
  calcNextDrawProbTitle: string;
  calcWhatIfDiscardPrefix: string;
  calcLiveDrawsHint: string;
  calcImprovingDrawsLabel: string;
  calcWinDrawBadge: string;
  calcWhatIfHint: string;
  // Wave 23: replay file import cap & interactive scoring pattern explanations
  replaysImportEmptyError: string;
  replaysImportTooLargeError: string;
  scoreRuleExplainHint: string;
  // Wave 24: Explore in Calculator from /puzzle
  puzzleExploreInCalculator: string;
  // Wave 25: "Score the Hand!" Faan Quiz & compact stream validation feedback
  scoreTheHandChallenge: string;
  puzzleScoreQuizTitle: string;
  puzzleScoreQuizSubtitle: string;
  puzzleScoreQuizCorrect: string;
  puzzleScoreQuizWrongPrefix: string;
  replaysImportCorruptCompactError: string;
  replayNotSavedNotice: string;
  replayPartlySavedNotice: string;
  // Wave 26: Calculator 1-tile hand upgrades & situational win context toggles
  calcSituationalLabel: string;
  calcLastTile: string;
  calcRobbingKong: string;
  calcKongReplacement: string;
  calcDoubleKong: string;
  calcOpeningWin: string;
  calcOpeningWinNone: string;
  calcHandUpgradesTitle: string;
  calcHandUpgradesHint: string;
  calcUpgradeDrop: string;
  calcUpgradeDraw: string;
  calcUpgradeTenpaiBadge: string;
  calcUpgradeTrySwap: string;
  // Wave 27: Tenpai Quality Grade badges & callouts
  tenpaiGradeElite: string;
  tenpaiGradeStrong: string;
  tenpaiGradePlayable: string;
  tenpaiGradeWeak: string;
  tenpaiGradeDead: string;
  tenpaiCalloutNoLive: string;
  tenpaiCalloutBelowMin: string;
  tenpaiCalloutHasDead: string;
  tenpaiCalloutPartialScorable: string;
  tenpaiOutsUnit: string;
  // Wave 28: Community Replays pagination & total count UI
  replaysCommunityCountPrefix: string;
  replaysCommunityCountOf: string;
  replaysCommunityLoadMore: string;
  replaysCommunityLoadingMore: string;
  // Wave 29: ClaimComparisonCard & Live Room Preview pill
  compareWhyOptimalClaimTitle: string;
  compareConcealedLabel: string;
  compareOpenLabel: string;
  compareWinBadge: string;
  roomPreviewOpen: string;
  roomPreviewInProgress: string;
  roomPreviewHostFallback: string;
  // Wave 32: Beginner Course Finish -> Daily Puzzle & Hand Calculator bridge + 3-locale Learn CTAs
  learnCtaStart: string;
  learnCtaContinue: string;
  learnCtaNoChinese: string;
  learnCtaShortSteps: string;
  learnCtaStepsDone: string;
  courseSummaryEyebrow: string;
  courseCompleteTitle: string;
  courseReadyTitle: string;
  courseCompleteBody: string;
  courseAllChaptersDone: string;
  courseContinueUnfinished: string;
  coursePlayGuidedHand: string;
  courseReviewCourse: string;
  courseBackToLobby: string;
  courseWhatsNextEyebrow: string;
  courseNextPuzzleDesc: string;
  courseNextCalculatorDesc: string;
  // Wave 33: Match Highlights strip & Community Replays Highest Faan sort
  replaysSortFaan: string;
  replayHighlightsTitle: string;
  replayHighlightBigHand: string;
  replayHighlightClutchWin: string;
  replayHighlightTenpaiRace: string;
  replayHighlightTurningPoint: string;
  replayHighlightBoldFold: string;
  // Wave 42: Localized Quick Match error codes
  quickMatchErrNetworkUnavailable: string;
  quickMatchErrInvalidServerUrl: string;
  quickMatchErrUnsupported: string;
  quickMatchErrRateLimited: string;
  quickMatchErrServerError: (status: number) => string;
  quickMatchErrInvalidMatchCode: string;
  quickMatchErrTimeout: string;
  quickMatchErrUnreachable: string;
  quickMatchErrAborted: string;
}

const EN: MessageCatalog = {
  back: 'Back',
  matchTitle: 'Match',
  pageNotFound: 'Page not found',
  pageNotFoundHint: 'Check the link or head back to the lobby to play, practise or open a replay.',
  howToPlayGuide: 'How to play',
  scoringGuide: 'Scoring guide',
  onlineMatch: 'Online match',
  onlineSubtitle: 'Join a room or find a table',
  practiceVsBots: 'Practice vs bots',
  practiceSubtitle: 'Offline · Three opponents',
  tutorial: 'Tutorial',
  lanOffline: 'LAN / offline',
  lanSubtitle: 'Play on the same Wi-Fi',
  hostLeftNotice: 'The host left, so the match has ended.',
  replays: 'Replays',
  replaysSubtitle: 'Step through past hands',
  joinMatch: 'Join match',
  createNewMatch: 'Create new match',
  browseOpenLobbies: 'Browse open lobbies',
  quickMatch: 'Quick Match',
  playVsBots: 'Play vs bots',
  resumeMatch: 'Resume match',
  joinLanMatch: 'Join LAN match',
  hostLanMatch: 'Host LAN match',
  openLibrary: 'Open library',
  matchCode: 'Match code',
  findingMatch: 'Finding…',
  create: 'Create',
  browse: 'Browse',
  inviteReady: (code) => `Invite ready for room ${code} — tap Join match to enter.`,
  inviteReadyShort: (code) => `Invite ready for room ${code} — tap Join match.`,
  practiceIntro: 'Adjust each bot’s skill before you start.',
  threeBots: { lead: '', comma: ' · ', and: ' · ', end: '' },
  vsBotsOffline: 'Offline practice',
  sameWifi: 'Same Wi-Fi',
  sameWifiNoAccounts: 'Same Wi-Fi · no accounts',
  lanIntro:
    'Host from this device and share the address and match code with friends on your Wi-Fi.',
  lanIntroGuest:
    'Enter the host’s address and match code. To host in a browser, create an online match.',
  lanOfflineHint: 'Works offline. No accounts. Use the same Wi‑Fi as the host.',
  startingHost: 'Starting host…',
  lanNoAddress: 'No LAN address found — are you on Wi-Fi?',
  lanStartFailed: (reason) => `Couldn't start the embedded server: ${reason}`,
  savedReplays: (replays) =>
    replays === 0
      ? 'No replays yet. Choose “Save replay” during play or turn on auto-record.'
      : `${replays} saved replay${replays === 1 ? '' : 's'}.`,
  appEyebrow: 'Hong Kong Mahjong',
  appTagline: '136 tiles · Play with friends or practise solo',
  displayName: 'Display name',
  editDisplayName: 'Edit display name',
  doneEditingName: 'Done editing display name',
  edit: 'EDIT',
  done: 'DONE',
  soundCredit: (site) => `Sound by ${site}`,
  assetCredit: 'Procedural tiles & felt · open source',
  joinLanPick: "Pick a nearby host below, or paste the host's URL + match code manually.",
  joinLanPaste: 'Enter the URL and match code shared by the host.',
  hostUrl: 'Host URL',
  nearbyHosts: 'NEARBY HOSTS',
  scanningHosts: 'Scanning the local network… nothing yet.',
  pickHost: (name) => `Pick host ${name}`,
  settings: 'Settings',
  stats: 'Stats',
  tileReference: 'Tile reference',
  settingsTitle: 'Settings',
  sectionRenderer: 'Table view',
  sectionQuality: 'Quality',
  sectionFelt: 'Felt',
  sectionTileBack: 'Tile back',
  sectionLanguage: 'Language',
  sectionBehaviour: 'Behaviour',
  oneHandedPlay: 'One-handed play',
  oneHandedPlayHint:
    'For phones held upright. Moves the main buttons within reach of the thumb you choose.',
  thumbSideLabels: { off: 'Off', left: 'Left', right: 'Right' },
  languageLabel: 'Display language',
  terminologyLabel: 'Claim terms',
  terminologyHint:
    'Choose Mandarin (Chi / Peng / Gang / Win) or Cantonese (Sheung / Pung / Kong / Sik Wu).',
  soundEffects: 'Sound effects',
  soundEffectsHint: 'Tile clack on discards + claims, dice roll, between-hand shuffle.',
  animations: 'Animations',
  animationsHint: 'Turn off to reduce motion (OS reduced-motion preference is always respected).',
  discardHint: 'Discard hint',
  discardHintHint: "Highlight the heuristic ranker's recommended discard on your turn.",
  confirmDiscard: 'Confirm discard (double-tap)',
  confirmDiscardHint: 'First tap selects and raises a tile; second tap discards it.',
  tileAssist: 'Tile corner indices & high contrast',
  tileAssistHint:
    'Show Western corner indices (1M–9S, E/S/W/N, C/F/B) with crisp high-contrast faces.',
  autoRecordReplays: 'Auto-record replays',
  menuTitle: 'Menu',
  menuSettingsHint: 'Table view, felt, tile backs, language and controls',
  menuGameLog: 'Game log',
  menuGameLogHint: 'Recent draws, discards and claims',
  menuTileReference: 'Tile reference',
  menuTileReferenceHint: 'Suits, winds, dragons & Western names',
  menuScoringRules: 'Scoring rules',
  menuScoringRulesHint: 'Hong Kong faan table with examples',
  menuLeaveMatch: 'Leave match',
  menuLeaveMatchHint: 'Return to the main lobby',
  confirmLeaveMatchTitle: 'Leave current match?',
  confirmLeaveMatchBody:
    'A match is still in progress. Leaving now will abandon your current hand.',
  confirmLeaveMatchStay: 'Stay',
  confirmLeaveMatchConfirm: 'Leave match',
  youWin: 'You win!',
  winsSuffix: 'wins!',
  drawnWallEmpty: 'Drawn — wall empty',
  startNextHand: 'Start next hand',
  viewBreakdown: 'View breakdown',
  personalStatsTitle: 'Personal stats',
  statsHands: 'Hands',
  statsWinRate: 'Win rate',
  statsWins: 'Wins',
  statsDraws: 'Draws',
  statsStreak: 'Streak',
  statsHighestFaan: 'Highest faan',
  statsYakuCollection: 'Pattern collection',
  statsReset: 'Reset stats',
  statsResetLabel: 'Reset personal stats',
  statsResetConfirm: 'Confirm reset personal stats',
  statsSelfDraws: (wins) => `${wins} self-draw`,
  statsBest: (streak) => `Best ${streak}`,
  statsAverage: (faan) => `Avg ${faan}`,
  dailyPuzzle: 'Daily Puzzle',
  dailyPuzzleSubtitle: 'Sharpen discard & wait reading every day',
  bestDiscardChallenge: 'Best Discard',
  findWaitsChallenge: 'Find All Waits',
  randomPractice: 'Random Practice',
  replayReview: 'Review',
  guessMyMove: 'Guess my move',
  tenpaiPreviewTitle: 'Tenpai wait breakdown',
  matchSummaryTitle: 'Final standings',
  extendedYakuLabel: 'Extended HK patterns',
  extendedYakuHint:
    'Adds Three Concealed Pungs (三暗刻), Pure Straight (一條龍), All Melded (全求人) & No Honors (無字).',
  practiceHints: 'Solo practice hints',
  practiceHintsHint:
    'In solo matches, suggest a discard and show how many tiles could improve your hand.',
  practiceHintTitle: 'Practice coach',
  dismiss: 'Dismiss',
  rulePresetsLabel: 'Presets',
  presetCasual: 'Casual',
  presetClassic3Faan: 'Classic 3-Faan',
  presetCompetitiveEast: 'Competitive East',
  presetFull4Wind: 'Full 4-Wind HK',
  replaysTabLocal: 'Local',
  replaysTabCommunity: 'Community',
  replaysSortRecent: 'Recent',
  replaysSortViews: 'Most viewed',
  replaysCommunityEmpty: 'No shared replays yet — share one from your local library!',
  replaysCommunityOffline: 'Community replays unavailable',
  replaysCommunitySubtitle: 'Shared matches from the community',
  resetFilters: 'Clear filters',
  replaysFilterModeLabel: 'Mode',
  replaysFilterFaanLabel: 'Min faan',
  replaysCommunitySearchPlaceholder: 'Search shared replays…',
  replaysViewsSuffix: 'views',
  puzzleBrand: 'HK Mahjong',
  puzzleClub: 'Club',
  puzzleParlor: 'Parlor',
  puzzleMaster: 'Master',
  puzzleShare: "Share today's results",
  puzzleShareManual: 'Copy the results below manually.',
  puzzleSweep: 'Daily Sweep',
  puzzleSolved: 'Solved',
  puzzleChallenges: 'Today’s challenges',
  puzzlePractice: 'Practice challenges',
  puzzleUnranked: 'Your streak stays the same',
  puzzleChooseChallenge: 'Choose a challenge',
  puzzleMode: 'Puzzle mode',
  puzzleDaily: 'Daily',
  puzzleTraining: 'Practice',
  puzzleStreak: 'Streak',
  puzzleBest: 'Best',
  puzzleClose: 'Close',
  puzzleMissed: 'Missed',
  puzzleOptimalCall: 'Optimal call:',
  puzzleBestCall: 'Best call was',
  puzzleDiscard: 'Discard',
  puzzleWait: 'Wait',
  puzzleHonors: 'Honors',
  puzzleLive: 'unseen',
  puzzleMin: 'Minimum',
  puzzleWall: 'Wall remaining',
  puzzleRound: 'Round',
  puzzleSeat: 'Seat',
  puzzleSelected: 'selected',
  puzzleNotSelected: 'Not selected',
  puzzleTenpai: 'Tenpai',
  puzzleRetry: 'Try again',
  puzzleNextDaily: 'Next daily challenge',
  puzzleDiscardNote: 'Keep shanten low and leave as many improving tiles as possible.',
  puzzleClaimWin: 'Win immediately with the discarded tile.',
  puzzleClaimPass: 'Keep the hand closed to preserve its scoring potential.',
  puzzleClaimPassKong:
    'The three you hold already count. A kong would open your closed hand and lose its extra faan.',
  puzzleClaimPeng: 'Secure a valuable triplet and advance the hand.',
  puzzleClaimChi: 'Complete a sequence and advance the hand.',
  puzzleClaimGang:
    'Your hand is open already, so the kong costs nothing and draws one more tile that may win.',
  puzzleBestDiscardTitle: 'Best Discard (14 tiles)',
  puzzleBestDiscardSubtitle:
    'Tap a tile to discard. Aim for a ready hand in the fewest steps, then keep the most ways to improve.',
  puzzleFindWaitsTitle: 'Find All Waits (13 tiles · Tenpai)',
  puzzleFindWaitsSubtitle:
    'This hand is ready (tenpai). Select every winning wait tile below, then check your answer.',
  puzzleCheckWaits: 'Check waits',
  puzzleNextRandom: 'Next random puzzle',
  puzzleBackToLobby: 'Lobby',
  puzzleTodaySolved: 'Solved today',
  reviewAccuracy: 'Decision accuracy',
  reviewKeyMoments: 'Key moments',
  reviewNoMistakes: 'No major mistakes detected for this seat.',
  reviewHandHidden: 'Hand hidden in this replay, so not graded.',
  reviewPractice: 'Practice',
  reviewHide: 'Hide',
  reviewNextDecision: 'Next decision →',
  tenpaiLiveTiles: 'Unseen winning tiles',
  tenpaiTableMin: 'Table min',
  tenpaiQualifies: 'Qualifies',
  tenpaiDead: 'Dead (0 unseen)',
  podiumBackToTable: 'Back to table',
  claimOrPassChallenge: 'Claim or Pass',
  puzzleClaimOrPassTitle: 'Claim or Pass (13 tiles + discard)',
  puzzleClaimOrPassSubtitle:
    'An opponent just discarded the highlighted tile. Choose the optimal claim or pass.',
  reviewAllSeats: 'All seats',
  podiumRematch: 'Rematch',
  lobbyFilterOpenSeats: 'Open seats',
  lobbyFilterAllFaan: 'Any faan',
  lobbyFilterAllLengths: 'Any length',
  makeHost: 'Make host',
  kickedNotice: 'You were removed from the room by the host.',
  roomExpiredNotice: 'The room was closed because nobody was playing in it.',
  keyboardShortcuts: 'Keyboard shortcuts',
  keyboardShortcutsHint: 'Hotkeys for live matches and replay playback.',
  shortcutsMatchSection: 'Match controls',
  shortcutsReplaySection: 'Replay playback',
  waitShapeLabel: 'Wait shape',
  waitingForGame: 'Waiting for the game to start…',
  connecting: 'Connecting…',
  connectingTo: 'Connecting to',
  reconnecting: 'Reconnecting…',
  connectionLost: 'Connection lost',
  reconnect: 'Reconnect',
  retryNow: 'Retry now',
  tryAgain: 'Try again',
  playHere: 'Play here',
  refreshNow: 'Refresh now',
  backToMainMenu: 'Back to main menu',
  noActiveMatch: 'No active match',
  noActiveMatchHint:
    "This match isn't available anymore — the original session has ended or the link doesn't carry enough info to restore it. Head back to the main menu to start a new one.",
  serverUnreachable: "Couldn't reach the match server.",
  serverUnreachableHint: 'Check your connection and try again.',
  joinRefused: "Couldn't join the match",
  refusedSuperseded: 'This game is open in another window.',
  refusedSeatTaken:
    'Your seat is still open in another window. Close it there, or wait a minute if you were just disconnected, then try again.',
  refusedRoomFull: 'This room is full.',
  refusedAuth: "Your place in this room couldn't be confirmed. Join again to take a seat.",
  refusedMatchCode: "That room code isn't valid. Check it and try again.",
  refusedVersion: 'The app needs an update before it can join this match.',
  refusedOther: 'The match server turned this connection down. Try again in a moment.',
  skillDrillsMode: 'Skill Drills',
  skillDrillsSolved: 'solved',
  skillDrillsNext: 'Next drill',
  skillDrillsOpponentTable: 'Threatening opponent',
  skillDrillsOpponentMelds: 'Exposed melds',
  skillDrillsOpponentDiscards: 'Safer discards (genbutsu)',
  reviewOpeningEfficiency: 'Opening hand efficiency',
  reviewAlreadyTenpai: 'Already tenpai',
  reviewDrawsToTenpai: 'draws to tenpai',
  reviewWinInDraws: 'draws to win',
  reviewTenpaiUnreached: 'Tenpai not reached',
  browseRefresh: 'Refresh',
  browseJoin: 'Join',
  browseWatch: 'Watch',
  browseLengthEndless: 'Endless',
  browseLengthEast: 'East',
  browseLengthFull: '4-Wind',
  browseIntro:
    'Live online matches with at least one human host. Tap Join to take a seat, or Watch to spectate.',
  browseNoMatch: 'No lobbies match these filters.',
  browseUnreachable: "Couldn't reach the lobby browser",
  browseUnreachableHint: 'Refresh to try again, or enter a match code in the lobby.',
  browseLoading: 'Loading…',
  browseEmpty:
    'No open lobbies right now. Host your own from the Online card, or refresh in a moment.',
  browseNoHost: '(no host)',
  browsePlaying: 'PLAYING',
  browseExtended: 'Extended patterns',
  browseSeats: ({ humans, bots, open, faanMin }) =>
    [
      `${humans} human${humans === 1 ? '' : 's'}`,
      ...(bots > 0 ? [`${bots} bot${bots === 1 ? '' : 's'}`] : []),
      open > 0 ? `${open} seat${open === 1 ? '' : 's'} open` : 'full',
      `faan ≥ ${faanMin}`,
    ].join(' · '),
  podiumFullMatchComplete: 'Four-Wind Match Complete',
  podiumEastMatchComplete: 'East Wind Match Complete',
  podiumMatchSummary: 'Match Summary',
  statsSavedLocallyHint:
    'Saved locally on this device across solo, online, and LAN hands (tutorials excluded).',
  statsConfirmErase: 'Erase local stats and pattern progress?',
  cancel: 'Cancel',
  reset: 'Reset',
  tenpaiLeftSuffix: 'unseen',
  tenpaiFaanUnit: 'faan',
  reviewGuessHint: 'Pick a discard before revealing what was played.',
  reviewJumpToNextDecision: 'Jump to next decision →',
  reviewJump: 'Jump →',
  puzzleOpponentDiscarded: 'Opponent discarded',
  puzzleYourSets: 'Your called set',
  puzzleTopCandidates: 'Top candidates',
  dvrLive: 'LIVE',
  dvrJumpToLive: 'Jump to live',
  dvrStepBack: 'Rewind one turn',
  dvrStepForward: 'Step forward one turn',
  replayDangerMap: 'Danger map',
  replayDangerCurrentDiscard: 'Latest discard',
  replayDangerHighRisk: 'High-risk live tiles',
  replayDangerSafest: 'Safest discards',
  replayDangerNoThreats: 'No active opponent threats on this frame.',
  replayDangerThreatsLabel: 'Threats',
  coachingAimPrefix: 'Aim',
  lobbyLiveOpen: 'open',
  lobbyLivePlaying: 'playing',
  lobbyLiveWatching: 'watching',
  learnBeginnerCourse: 'Beginner Course',
  learnChapters: 'Chapters',
  learnTiles: 'Tiles',
  learnSummary: 'Summary',
  learnBack: '‹ Previous',
  learnContinue: 'Continue →',
  learnFinish: 'Finish →',
  learnContinueLabel: 'Continue',
  learnFinishLabel: 'Finish course',
  learnPreviousStep: 'Previous step',
  learnChapter: (chapter) => `Chapter ${chapter}`,
  learnStep: (step, title, done) => `Step ${step}: ${title}${done ? ', completed' : ''}`,
  learnSummaryStep: 'Summary & Guided Hand',
  learnSummaryLabel: 'Course summary and guided hand',
  learnNextUnfinished: (title) => `Go to next unfinished step: ${title}`,
  learnPairOf: (tile) => `${tile} pair`,
  learnWaitShapes: ['Open-ended', 'Inside', 'Edge'],
  learnHonorShort: {
    E: 'East',
    S: 'South',
    W: 'West',
    N: 'North',
    Z: 'Red',
    F: 'Green',
    B: 'White',
  },
  learnCorrect: 'Correct',
  learnTryAgain: 'Try again — pick another option',
  tilesLookup: 'Lookup',
  tilesPocketCard: 'Pocket card',
  tilesAll: 'All',
  tilesPhysicalSummary: '34 faces · 4 copies each · Tap to enlarge.',
  tilesFamilyMan: 'Characters',
  tilesFamilyPin: 'Dots',
  tilesFamilySou: 'Bamboo',
  tilesFamilyWinds: 'Winds',
  tilesFamilyDragons: 'Dragons',
  reviewMatchBreakdown: 'Match breakdown',
  reviewOverall: 'Overall',
  reviewAvgEfficiency: 'Avg draws to tenpai',
  reviewBiggestTurningPoint: 'Biggest turning point',
  handCalculator: 'Hand Calculator',
  handCalculatorSubtitle: 'Build a hand to see your waits, best discards and Hong Kong faan.',
  calcPresetsLabel: 'Quick examples',
  calcExampleWaiting: 'Find waits',
  calcExampleDiscard: 'Best discard',
  calcScoringOptions: 'Scoring options',
  calcJumpHand: 'Hand',
  resultLabel: 'Result',
  calcJumpTiles: 'Add tiles',
  calcJumpRules: 'Scoring',
  calcNotationLabel: 'Hand notation',
  calcNotationPlaceholder: 'e.g. 123m 456p 789s EE ZZ or [123m]',
  calcCopyNotation: 'Copy notation',
  calcCopied: 'Copied!',
  calcCopyFailed: 'Copy failed',
  calcCopyManualLabel: 'Select the text below to copy it manually.',
  calcClear: 'Clear',
  calcHandLabel: 'Current hand',
  calcEmptyHandHint: 'Tap a tile, choose an example or type a hand like 123m 456p 789s EE ZZ.',
  calcTooManyTiles: 'A hand has at most 14 tiles (a kong counts as 3). Remove the extra ones.',
  calcTapToRemoveHint: 'Tap a concealed tile to remove it.',
  calcAddTile: (tile) => `Add ${tile}`,
  calcRemoveTile: (tile) => `Remove ${tile}`,
  calcRemoveWinningTile: (tile) => `Remove Win tile ${tile}`,
  calcSelfDraw: 'Self-draw',
  calcWinMethod: 'Win method',
  calcEmptyResult: 'Enter 13 tiles to see waits, or 14 to score a win or compare discards.',
  calcRon: 'Discard win',
  calcSeatWind: 'Seat wind',
  calcPrevailingWind: 'Prevailing wind',
  calcExtendedYaku: 'Extended HK patterns',
  calcHkExponential: 'HK doubling',
  calcFaanMin: 'Min faan',
  calcFaanCap: 'Faan cap',
  calcNoFaanCap: 'No cap',
  calcPaletteLabel: 'Tile palette (tap to add)',
  calcPaletteDisabledError: 'Fix or clear the notation error to add tiles.',
  calcPaletteDisabledFull: 'Hand is full (14/14). Remove a tile before adding another.',
  calcModeWin: 'Winning hand',
  calcModeWaiting: '13-tile hand',
  calcModeDiscard: '14 tiles · Choose a discard',
  calcShantenLabel: 'Shanten',
  calcTenpaiLabel: 'Tenpai (0 shanten)',
  calcWaitsLabel: 'Winning waits',
  calcWaitShapeAlso: (shape) => `Also: ${shape}`,
  calcBestDiscardsLabel: 'Recommended discards',
  calcYakuTargetsLabel: 'Scoring paths',
  calcMeetsMinFaan: 'Meets min faan',
  calcBelowMinFaan: 'Below min faan',
  tenpaiSelfDrawOnly: 'Self-draw only',
  tenpaiDiscardOnly: 'Discard win only',
  tenpaiRestricted: 'Only some qualify',
  tenpaiMixedMethods: 'Win method varies',
  calcShapeWaits: 'Waits',
  calcWinningDraw: 'Self-draw odds',
  calcWinningDrawHint:
    'Only unseen copies that reach the minimum on a self-draw count towards these odds.',
  calcPayoutLabel: 'Winner payout',
  calcNoWaitsHint:
    'Shanten counts the steps to a ready hand. At 0, one more tile can complete your hand.',
  calcUkeireUnit: 'tiles',
  replaysFilterModeAll: 'All',
  replaysFilterModeOnline: 'Online',
  replaysFilterModeSolo: 'Solo',
  replaysFilterModeLan: 'LAN',
  replaysFilterFaanAny: 'Any faan',
  replaysFilterFaan3: '3+ faan',
  replaysFilterFaan6: '6+ faan',
  calcCopyLink: 'Copy link',
  calcLinkCopied: 'Link copied!',
  calcWinningTileBadge: 'Win tile',
  openInCalculator: 'Open in Calculator',
  tryInCalculator: 'Try in Calculator',
  scoringSearchPlaceholder: 'Search patterns (English, 中文, pinyin)…',
  scoringSearchEmpty: 'No scoring patterns match your search.',
  scoringClearSearch: 'Clear search',
  scoringShowExtended: 'Extended HK patterns',
  calcDecompositionTitle: 'Grouped winning hand',
  calcGroupPair: 'Pair',
  calcSevenPairs: 'Seven pairs',
  calcThirteenOrphans: 'Thirteen orphans',
  calcStructureTitle: 'Hand structure',
  calcStructureGroups: 'Completed sets',
  calcStructurePairs: 'Pairs',
  calcStructureTaatsu: 'Proto-melds',
  calcStructureIsolated: 'Isolated tiles',
  replaysDownloadJson: 'Download JSON',
  tilesScoringSectionTitle: 'Scoring patterns',
  replayOpponentPressure: 'Opponent pressure',
  replayTenpaiLikelihood: 'tenpai est.',
  replaysDownloadFile: 'Download .json',
  replayOptions: 'Replay options',
  replayExport: 'Copy replay JSON',
  replayShare: 'Share link',
  replayDelete: 'Delete replay',
  replaysSaveCopy: 'Save copy',
  replaysDownloadedToast: 'Replay download started',
  compareWhyOptimalTitle: 'Why was the optimal discard better?',
  compareOptimalLabel: 'Optimal',
  compareYourPickLabel: 'Your pick',
  compareActualPlayLabel: 'Actual play',
  compareShantenCol: 'Shanten',
  compareUkeireCol: 'Unseen',
  compareDangerCol: 'Danger',
  replaysImportJsonFile: 'Import .json file',
  compareNextDrawLabel: 'Next-draw improve',
  calcNextDrawProbTitle: 'Next draw',
  calcWhatIfDiscardPrefix: 'After discarding',
  calcLiveDrawsHint:
    'These odds count every unseen copy that would move your hand closer to winning.',
  calcImprovingDrawsLabel: 'Top improving draws',
  calcWinDrawBadge: 'Win',
  calcWhatIfHint:
    'Shanten counts the steps to a ready hand. Select a discard to see which tiles help.',
  replaysImportEmptyError: 'Selected replay file is empty.',
  replaysImportTooLargeError: 'Replay file exceeds the 100 MB import limit.',
  scoreRuleExplainHint: 'Tap any pattern for its rule explanation.',
  puzzleExploreInCalculator: 'Explore in Calculator',
  scoreTheHandChallenge: 'Score the Hand',
  puzzleScoreQuizTitle: 'Score the Hand',
  puzzleScoreQuizSubtitle: 'How many faan is this winning hand worth under Hong Kong rules?',
  puzzleScoreQuizCorrect: 'Spot on!',
  puzzleScoreQuizWrongPrefix: 'Exact score:',
  replaysImportCorruptCompactError: 'Compact replay file is corrupted or malformed.',
  replayNotSavedNotice:
    'The replay of that match was not saved because storage is full or blocked. Deleting old replays makes room.',
  replayPartlySavedNotice:
    'The replay of that match stops where it was last saved, because storage is full. Deleting old replays makes room.',
  calcSituationalLabel: 'Situational bonuses',
  calcLastTile: 'Last tile',
  calcRobbingKong: 'Robbing kong',
  calcKongReplacement: 'Kong replacement',
  calcDoubleKong: '2× Double kong',
  calcOpeningWin: 'Win on the opening turns',
  calcOpeningWinNone: 'No',
  calcHandUpgradesTitle: 'Suggested 1-tile upgrades',
  calcHandUpgradesHint: 'Swap one tile to reduce shanten or reach tenpai.',
  calcUpgradeDrop: 'Drop',
  calcUpgradeDraw: 'Draw',
  calcUpgradeTenpaiBadge: 'Tenpai!',
  calcUpgradeTrySwap: 'Try swap',
  tenpaiGradeElite: 'Elite',
  tenpaiGradeStrong: 'Strong',
  tenpaiGradePlayable: 'Playable',
  tenpaiGradeWeak: 'Weak',
  tenpaiGradeDead: 'Dead',
  tenpaiCalloutNoLive: 'All copies of your winning tiles are visible. Change your wait or defend.',
  tenpaiCalloutBelowMin: 'No unseen wait meets the table minimum faan.',
  tenpaiCalloutHasDead: 'Some waits are already dead (0 unseen).',
  tenpaiCalloutPartialScorable: 'Only some waits meet the minimum faan.',
  tenpaiOutsUnit: 'unseen',
  replaysCommunityCountPrefix: 'Showing',
  replaysCommunityCountOf: 'of',
  replaysCommunityLoadMore: 'Load more',
  replaysCommunityLoadingMore: 'Loading more…',
  compareWhyOptimalClaimTitle: 'Why was the optimal call better?',
  compareConcealedLabel: 'Concealed',
  compareOpenLabel: 'Open',
  compareWinBadge: 'Win',
  roomPreviewOpen: 'Open',
  roomPreviewInProgress: 'In progress',
  roomPreviewHostFallback: 'Room',
  learnCtaStart: 'Learn mahjong',
  learnCtaContinue: 'Continue learning',
  learnCtaNoChinese: 'No Chinese needed',
  learnCtaShortSteps: 'short steps.',
  learnCtaStepsDone: 'steps done',
  courseSummaryEyebrow: 'Course Summary',
  courseCompleteTitle: 'Course Complete',
  courseReadyTitle: 'Ready to Practice?',
  courseCompleteBody:
    'You finished every step of the beginner course. Put it into practice with a guided hand against the table.',
  courseAllChaptersDone: 'All 6 chapters answered correctly',
  courseContinueUnfinished: 'Continue unfinished step →',
  coursePlayGuidedHand: 'Play a guided hand',
  courseReviewCourse: 'Review course',
  courseBackToLobby: 'Back to Lobby',
  courseWhatsNextEyebrow: "What's Next",
  courseNextPuzzleDesc:
    'Sharpen discards, waits, calls, and HK faan scoring with 4 daily challenges.',
  courseNextCalculatorDesc:
    'Build any 13- or 14-tile hand to inspect shanten, waits, and live HK faan.',
  replaysSortFaan: 'Highest faan',
  replayHighlightsTitle: 'Match highlights',
  replayHighlightBigHand: 'Big hand',
  replayHighlightClutchWin: 'Clutch win',
  replayHighlightTenpaiRace: 'Tenpai race',
  replayHighlightTurningPoint: 'Turning point',
  replayHighlightBoldFold: 'Bold fold',
  quickMatchErrNetworkUnavailable: 'Network unavailable on this device.',
  quickMatchErrInvalidServerUrl: 'Invalid match server URL.',
  quickMatchErrUnsupported: 'Quick Match is not supported by this server yet.',
  quickMatchErrRateLimited: 'Too many requests — try again in a moment.',
  quickMatchErrServerError: (status) => `Match server returned ${status}.`,
  quickMatchErrInvalidMatchCode: 'Server returned an invalid match code.',
  quickMatchErrTimeout: 'Quick Match timed out. Please try again.',
  quickMatchErrUnreachable: 'Could not reach the match server. Check your connection.',
  quickMatchErrAborted: 'Quick Match was cancelled.',
};

const ZH_HK: MessageCatalog = {
  back: '返回',
  matchTitle: '對局',
  pageNotFound: '找不到這個頁面',
  pageNotFoundHint: '請檢查連結，或返回大堂開局、練習或觀看回放。',
  howToPlayGuide: '玩法指南',
  scoringGuide: '計番指南',
  onlineMatch: '線上對局',
  onlineSubtitle: '與朋友經互聯網開枱',
  practiceVsBots: '單人練習',
  practiceSubtitle: '單機離線 · 與電腦對戰',
  tutorial: '新手教學',
  lanOffline: '區域網 / 離線',
  lanSubtitle: '同 Wi-Fi 面對面開枱',
  hostLeftNotice: '房主已離開，對局結束。',
  replays: '對局回放',
  replaysSubtitle: '重溫已儲存的對局記錄',
  joinMatch: '加入對局',
  createNewMatch: '建立對局',
  browseOpenLobbies: '瀏覽房間',
  quickMatch: '快速配對',
  playVsBots: '開始練習',
  resumeMatch: '繼續對局',
  joinLanMatch: '加入區域網對局',
  hostLanMatch: '建立區域網房間',
  openLibrary: '開啟回放庫',
  matchCode: '房號',
  findingMatch: '配對中…',
  create: '建立',
  browse: '瀏覽',
  inviteReady: (code) => `已收到房間 ${code} 的邀請，輕觸「加入對局」。`,
  inviteReadyShort: (code) => `已收到房間 ${code} 的邀請，輕觸「加入對局」。`,
  practiceIntro: '開局前可在等候室設定三位對手的程度。',
  threeBots: { lead: '三個電腦：', comma: '、', and: '和', end: '。離線也可以玩。' },
  vsBotsOffline: '對電腦 · 離線',
  sameWifi: '同一 Wi-Fi',
  sameWifiNoAccounts: '同一 Wi-Fi · 免註冊',
  lanIntro: '在這部裝置建立房間，將網址及房號分享給同一 Wi-Fi 的朋友。',
  lanIntroGuest: '輸入房主的網址及房號即可加入。如想在瀏覽器開枱，請建立線上對局。',
  lanOfflineHint: '請與房主連接同一 Wi-Fi，無需上網或註冊。',
  startingHost: '正在建立房間…',
  lanNoAddress: '找不到區域網位址，請檢查是否已連接 Wi-Fi。',
  lanStartFailed: (reason) => `未能啟動本機伺服器：${reason}`,
  savedReplays: (replays) =>
    replays === 0
      ? '未有回放。在對局選單按「儲存回放」，或開啟自動儲存。'
      : `已儲存 ${replays} 個回放。可逐步重溫每一局，查看各家的手牌。`,
  appEyebrow: '香港麻雀',
  appTagline: '136 隻牌 · 與朋友開枱，或單人練習',
  displayName: '顯示名稱',
  editDisplayName: '更改顯示名稱',
  doneEditingName: '完成更改顯示名稱',
  edit: '更改',
  done: '完成',
  soundCredit: (site) => `音效：${site}`,
  assetCredit: '牌面與枱布由程式繪製 · 開放原始碼',
  joinLanPick: '在下方選擇附近的房主，或自行貼上房主的網址和房號。',
  joinLanPaste: '向房主索取網址和房號，然後貼在下方。',
  hostUrl: '房主網址',
  nearbyHosts: '附近的房主',
  scanningHosts: '正在搜尋區域網…暫時未找到。',
  pickHost: (name) => `選擇房主 ${name}`,
  settings: '設定',
  stats: '戰績',
  tileReference: '牌面圖鑑',
  settingsTitle: '設定',
  sectionRenderer: '牌桌畫面',
  sectionQuality: '畫質',
  sectionFelt: '枱布',
  sectionTileBack: '牌背',
  sectionLanguage: '語言與術語',
  sectionBehaviour: '操作與音效',
  oneHandedPlay: '單手操作',
  oneHandedPlayHint: '適用於直向握持的手機。主要按鈕會移到所選拇指容易按到的位置。',
  thumbSideLabels: { off: '關閉', left: '左手', right: '右手' },
  languageLabel: '顯示語言',
  terminologyLabel: '上碰槓叫法',
  terminologyHint: '切換普通話（吃 / 碰 / 槓 / 糊）或廣東話（上 / 碰 / 槓 / 食糊）。',
  soundEffects: '音效',
  soundEffectsHint: '打牌、上碰槓、擲骰及洗牌音效。',
  animations: '動畫效果',
  animationsHint: '關閉可減少動態效果（亦會遵循系統設定）。',
  discardHint: '出牌建議',
  discardHintHint: '輪到你時標示演算法建議的捨牌。',
  confirmDiscard: '雙擊確認打牌',
  confirmDiscardHint: '點一下選取並提起麻雀牌，再點一下打出。',
  tileAssist: '角標與高對比牌面',
  tileAssistHint: '於牌角顯示 1M–9S、E/S/W/N、C/F/B 標記並加強對比度。',
  autoRecordReplays: '自動儲存回放',
  menuTitle: '選單',
  menuSettingsHint: '牌桌畫面、枱布、牌背、語言與操作設定',
  menuGameLog: '牌局記錄',
  menuGameLogHint: '檢視最近的摸牌、打牌與上碰槓',
  menuTileReference: '牌面圖鑑',
  menuTileReferenceHint: '萬、筒、索、風牌與三元牌對照',
  menuScoringRules: '計番表',
  menuScoringRulesHint: '香港麻雀番種與例牌',
  menuLeaveMatch: '離開對局',
  menuLeaveMatchHint: '返回主大廳',
  confirmLeaveMatchTitle: '離開目前對局？',
  confirmLeaveMatchBody: '目前仍有進行中的對局，現在離開將會放棄這局牌。',
  confirmLeaveMatchStay: '留低',
  confirmLeaveMatchConfirm: '離開對局',
  youWin: '你食糊了！',
  winsSuffix: '食糊！',
  drawnWallEmpty: '流局 — 牌牆已盡',
  startNextHand: '開始下一局',
  viewBreakdown: '檢視番種明細',
  personalStatsTitle: '個人戰績',
  statsHands: '局數',
  statsWinRate: '勝率',
  statsWins: '勝局',
  statsDraws: '流局',
  statsStreak: '連勝',
  statsHighestFaan: '最高番數',
  statsYakuCollection: '番種圖鑑收集',
  statsReset: '重設戰績',
  statsResetLabel: '重設個人戰績',
  statsResetConfirm: '確認重設個人戰績',
  statsSelfDraws: (wins) => `自摸 ${wins} 次`,
  statsBest: (streak) => `最長 ${streak}`,
  statsAverage: (faan) => `平均 ${faan}`,
  dailyPuzzle: '每日一題',
  dailyPuzzleSubtitle: '每日練習捨牌與叫糊判斷',
  bestDiscardChallenge: '最佳捨牌',
  findWaitsChallenge: '找出食糊牌',
  randomPractice: '隨機練習',
  replayReview: '對局覆盤',
  guessMyMove: '猜猜我會打邊隻',
  tenpaiPreviewTitle: '叫糊番數預覽',
  matchSummaryTitle: '最終排名',
  extendedYakuLabel: '擴展港式番種',
  extendedYakuHint: '啟用三暗刻、一條龍、全求人與無字。',
  practiceHints: '單人練習教練提示',
  practiceHintsHint: '僅於單人對局輪到你時顯示建議捨牌、向聽數與有效牌隻數。',
  practiceHintTitle: '牌局教練',
  dismiss: '隱藏',
  rulePresetsLabel: '快速預設',
  presetCasual: '休閒 0 番',
  presetClassic3Faan: '經典 3 番',
  presetCompetitiveEast: '競技東風圈',
  presetFull4Wind: '完整四風圈',
  replaysTabLocal: '本機回放',
  replaysTabCommunity: '社群精選',
  replaysSortRecent: '最新分享',
  replaysSortViews: '最多觀看',
  replaysCommunityEmpty: '暫無社群分享回放 — 可從本機回放分享第一局！',
  replaysCommunityOffline: '暫時無法連線至社群回放',
  replaysCommunitySubtitle: '社群玩家分享的對局回放',
  resetFilters: '清除篩選',
  replaysFilterModeLabel: '模式',
  replaysFilterFaanLabel: '最低番數',
  replaysCommunitySearchPlaceholder: '搜尋社群回放…',
  replaysViewsSuffix: '次觀看',
  puzzleBrand: '港式麻雀',
  puzzleClub: '入門',
  puzzleParlor: '進階',
  puzzleMaster: '大師',
  puzzleShare: '分享今日成績',
  puzzleShareManual: '請手動複製以下成績。',
  puzzleSweep: '今日全勝',
  puzzleSolved: '已解答',
  puzzleChallenges: '今日四題',
  puzzlePractice: '練習題',
  puzzleUnranked: '不影響連續日數',
  puzzleChooseChallenge: '選擇題目',
  puzzleMode: '題目模式',
  puzzleDaily: '每日',
  puzzleTraining: '練習',
  puzzleStreak: '連續日數',
  puzzleBest: '最高',
  puzzleClose: '差一點',
  puzzleMissed: '未答中',
  puzzleOptimalCall: '最佳選擇：',
  puzzleBestCall: '最佳選擇是',
  puzzleDiscard: '打出',
  puzzleWait: '食糊牌',
  puzzleHonors: '字牌',
  puzzleLive: '隻未見',
  puzzleMin: '起糊',
  puzzleWall: '牌牆餘牌',
  puzzleRound: '圈風',
  puzzleSeat: '門風',
  puzzleSelected: '已選',
  puzzleNotSelected: '未選',
  puzzleTenpai: '叫糊',
  puzzleRetry: '再試一次',
  puzzleNextDaily: '下一題每日挑戰',
  puzzleDiscardNote: '先減少向聽數，再保留最多有效進張。',
  puzzleClaimWin: '這隻捨牌可即時食糊。',
  puzzleClaimPass: '保持門清，保留足夠番數的機會。',
  puzzleClaimPassKong: '手上三隻已經計番，開槓只會破壞門清，白白少一番。',
  puzzleClaimPeng: '碰出有價值的刻子，加快成手。',
  puzzleClaimChi: '上牌組成順子，加快成手。',
  puzzleClaimGang: '你已經有副露，開槓沒有損失，還可以多補一隻牌，有機會即時食糊。',
  puzzleBestDiscardTitle: '最佳捨牌（14 隻）',
  puzzleBestDiscardSubtitle: '點選你會打出的牌，以追求最少向聽數與最多有效進張。',
  puzzleFindWaitsTitle: '找出食糊牌（13 隻 · 叫糊）',
  puzzleFindWaitsSubtitle: '這手牌已叫糊，請於下方選出所有食糊牌後核對答案。',
  puzzleCheckWaits: '核對答案',
  puzzleNextRandom: '下一題隨機練習',
  puzzleBackToLobby: '大廳',
  puzzleTodaySolved: '今日已完成',
  reviewAccuracy: '決策準確率',
  reviewKeyMoments: '關鍵轉折',
  reviewNoMistakes: '此座位未發現明顯失誤。',
  reviewHandHidden: '此回放未顯示其手牌，不作評分。',
  reviewPractice: '練習',
  reviewHide: '收起',
  reviewNextDecision: '下一個決策 →',
  tenpaiLiveTiles: '未見食糊牌',
  tenpaiTableMin: '起糊番數',
  tenpaiQualifies: '符合起糊',
  tenpaiDead: '已絕張（0 隻未見）',
  podiumBackToTable: '返回牌桌',
  claimOrPassChallenge: '上碰槓或過',
  puzzleClaimOrPassTitle: '上碰槓決策（13 隻 + 對手捨牌）',
  puzzleClaimOrPassSubtitle: '對手剛打出標示的麻雀牌，請判斷應該上、碰、槓還是過。',
  reviewAllSeats: '全場準確率',
  podiumRematch: '再來一局',
  lobbyFilterOpenSeats: '有空位',
  lobbyFilterAllFaan: '不限番數',
  lobbyFilterAllLengths: '全部長度',
  makeHost: '設為房主',
  kickedNotice: '你已被房主移出房間。',
  roomExpiredNotice: '房間因無人遊玩而關閉。',
  keyboardShortcuts: '鍵盤快捷鍵',
  keyboardShortcutsHint: '檢視對局與回放的鍵盤快捷操作。',
  shortcutsMatchSection: '對局快捷鍵',
  shortcutsReplaySection: '回放控制',
  waitShapeLabel: '叫糊型態',
  waitingForGame: '等待對局開始…',
  connecting: '連線中…',
  connectingTo: '正在連線至',
  reconnecting: '重新連線中…',
  connectionLost: '連線已中斷',
  reconnect: '重新連線',
  retryNow: '立即重試',
  tryAgain: '再試一次',
  playHere: '在此繼續',
  refreshNow: '重新整理',
  backToMainMenu: '返回大廳',
  noActiveMatch: '沒有進行中的對局',
  noActiveMatchHint: '這場對局已結束，或連結資料不足，無法還原。請返回大廳開始新對局。',
  serverUnreachable: '無法連接對局伺服器。',
  serverUnreachableHint: '請檢查網絡連線，然後再試。',
  joinRefused: '未能加入對局',
  refusedSuperseded: '此對局已在另一個視窗開啟。',
  refusedSeatTaken: '你的座位仍在另一個視窗使用中。請先關閉該視窗；如剛剛斷線，請稍等一分鐘再試。',
  refusedRoomFull: '房間已滿。',
  refusedAuth: '未能確認你在此房間的座位，請重新加入。',
  refusedMatchCode: '房號無效，請檢查後再試。',
  refusedVersion: '應用程式需要更新才可加入此對局。',
  refusedOther: '伺服器拒絕了這次連線，請稍後再試。',
  skillDrillsMode: '專項訓練',
  skillDrillsSolved: '題完成',
  skillDrillsNext: '下一題訓練',
  skillDrillsOpponentTable: '警戒對手桌面',
  skillDrillsOpponentMelds: '已副露面子',
  skillDrillsOpponentDiscards: '較安全的熟張',
  reviewOpeningEfficiency: '起手牌效基準',
  reviewAlreadyTenpai: '起手已叫糊',
  reviewDrawsToTenpai: '巡叫糊',
  reviewWinInDraws: '巡食糊',
  reviewTenpaiUnreached: '未能叫糊',
  browseRefresh: '重新整理',
  browseJoin: '加入',
  browseWatch: '觀戰',
  browseLengthEndless: '不限局',
  browseLengthEast: '東風圈',
  browseLengthFull: '四風圈',
  browseNoMatch: '沒有符合篩選條件的對局。',
  browseIntro: '以下是有真人房主的線上對局。輕觸「加入」入座，或輕觸「觀戰」旁觀。',
  browseUnreachable: '未能載入公開房間',
  browseUnreachableHint: '請重新整理，或返回大堂直接輸入房號加入對局。',
  browseLoading: '載入中…',
  browseEmpty: '暫時沒有公開房間。你可以在「線上對局」自行建立，或稍後重新整理。',
  browseNoHost: '（沒有房主）',
  browsePlaying: '對局中',
  browseExtended: '擴展番種',
  browseSeats: ({ humans, bots, open, faanMin }) =>
    [
      `${humans} 位玩家`,
      ...(bots > 0 ? [`${bots} 個電腦`] : []),
      open > 0 ? `${open} 個空位` : '已滿',
      `${faanMin} 番起糊`,
    ].join(' · '),
  podiumFullMatchComplete: '四風圈對局結束',
  podiumEastMatchComplete: '東風圈對局結束',
  podiumMatchSummary: '對局結算',
  statsSavedLocallyHint: '儲存於本機裝置，涵蓋單人、線上與區域網對局（不含教學）。',
  statsConfirmErase: '確定清除所有本機戰績與番種圖鑑？',
  cancel: '取消',
  reset: '重設',
  tenpaiLeftSuffix: '隻未見',
  tenpaiFaanUnit: '番',
  reviewGuessHint: '先點選你會打出的牌，再揭曉實際對局選擇。',
  reviewJumpToNextDecision: '跳至下一個決策 →',
  reviewJump: '跳轉 →',
  puzzleOpponentDiscarded: '對手捨牌',
  puzzleYourSets: '你的副露',
  puzzleTopCandidates: '最佳候選',
  dvrLive: '直播',
  dvrJumpToLive: '返回直播',
  dvrStepBack: '後退一回合',
  dvrStepForward: '前進一回合',
  replayDangerMap: '危險熱圖',
  replayDangerCurrentDiscard: '最新捨牌',
  replayDangerHighRisk: '高危生張',
  replayDangerSafest: '最安全牌',
  replayDangerNoThreats: '這一步暫無明顯的對手叫糊威脅。',
  replayDangerThreatsLabel: '警戒對象',
  coachingAimPrefix: '目標番種',
  lobbyLiveOpen: '公開房',
  lobbyLivePlaying: '人對局中',
  lobbyLiveWatching: '人觀戰',
  learnBeginnerCourse: '新手入門課程',
  learnChapters: '章節',
  learnTiles: '牌面',
  learnSummary: '總結',
  learnBack: '‹ 上一步',
  learnContinue: '繼續 →',
  learnFinish: '完成 →',
  learnContinueLabel: '繼續',
  learnFinishLabel: '完成課程',
  learnPreviousStep: '上一步',
  learnChapter: (chapter) => `第 ${chapter} 章`,
  learnStep: (step, title, done) => `步驟 ${step} ${title}${done ? '，已完成' : ''}`,
  learnSummaryStep: '總結與指導牌局',
  learnSummaryLabel: '課程總結與指導牌局',
  learnNextUnfinished: (title) => `前往下一個未完成的步驟：${title}`,
  learnPairOf: (tile) => `一對${tile}`,
  learnWaitShapes: ['兩面', '嵌張', '邊張'],
  learnHonorShort: { E: '東風', S: '南風', W: '西風', N: '北風', Z: '紅中', F: '發財', B: '白板' },
  learnCorrect: '答對了',
  learnTryAgain: '再試一次 — 選擇其他選項',
  tilesLookup: '圖鑑查詢',
  tilesPocketCard: '隨身速查卡',
  tilesAll: '全部',
  tilesPhysicalSummary: '共 34 種牌面 · 各 4 隻 · 點選放大檢視。',
  tilesFamilyMan: '萬子',
  tilesFamilyPin: '筒子',
  tilesFamilySou: '索子',
  tilesFamilyWinds: '風牌',
  tilesFamilyDragons: '三元牌',
  reviewMatchBreakdown: '多局總覽',
  reviewOverall: '全場總準確率',
  reviewAvgEfficiency: '平均叫糊巡數',
  reviewBiggestTurningPoint: '全場最大轉折點',
  handCalculator: '牌型計番機',
  handCalculatorSubtitle: '自由組合 13 或 14 隻牌，即時檢視向聽數、叫糊隻數與港式番數。',
  calcPresetsLabel: '快速範例',
  calcExampleWaiting: '找出叫糊牌',
  calcExampleDiscard: '最佳出牌',
  calcScoringOptions: '計番設定',
  calcJumpHand: '手牌',
  resultLabel: '結果',
  calcJumpTiles: '選牌',
  calcJumpRules: '計番',
  calcNotationLabel: '牌型簡寫',
  calcNotationPlaceholder: '例：123m 456p 789s EE ZZ 或 [123m]',
  calcCopyNotation: '複製牌型',
  calcCopied: '已複製',
  calcCopyFailed: '複製失敗',
  calcCopyManualLabel: '無法自動複製，請手動選取複製：',
  calcClear: '清空',
  calcHandLabel: '目前手牌',
  calcEmptyHandHint: '點選麻雀牌、選擇範例，或輸入如 123m 456p 789s EE ZZ。',
  calcTooManyTiles: '一手牌最多 14 隻（槓算 3 隻），請移除多出的牌。',
  calcTapToRemoveHint: '點一下手牌即可移除。',
  calcAddTile: (tile) => `加入一隻${tile}`,
  calcRemoveTile: (tile) => `移除一隻${tile}`,
  calcRemoveWinningTile: (tile) => `移除食糊牌：${tile}`,
  calcSelfDraw: '自摸',
  calcWinMethod: '糊牌方式',
  calcEmptyResult: '輸入 13 隻牌查看叫糊牌，或輸入 14 隻牌計番或比較出牌。',
  calcRon: '出沖',
  calcSeatWind: '門風',
  calcPrevailingWind: '圈風',
  calcExtendedYaku: '擴展港式番種',
  calcHkExponential: '港式每番加倍',
  calcFaanMin: '起糊番數',
  calcFaanCap: '封頂番數',
  calcNoFaanCap: '不封頂',
  calcPaletteLabel: '選牌盤（點選加入）',
  calcPaletteDisabledError: '請先修正或清空牌型錯誤，再點選加牌。',
  calcPaletteDisabledFull: '已達 14 隻上限，點一下手牌即可移除。',
  calcModeWin: '食糊牌型',
  calcModeWaiting: '13 隻手牌',
  calcModeDiscard: '14 隻牌 · 選擇出牌',
  calcShantenLabel: '向聽數',
  calcTenpaiLabel: '叫糊（0 向聽）',
  calcWaitsLabel: '食糊牌',
  calcWaitShapeAlso: (shape) => `亦可作：${shape}`,
  calcBestDiscardsLabel: '建議出牌',
  calcYakuTargetsLabel: '可攻番種方向',
  calcMeetsMinFaan: '達起糊番數',
  calcBelowMinFaan: '未達起糊番數',
  tenpaiSelfDrawOnly: '只可自摸',
  tenpaiDiscardOnly: '只可食出沖',
  tenpaiRestricted: '部分符合起糊',
  tenpaiMixedMethods: '糊牌方式視乎牌面',
  calcShapeWaits: '能完成牌型的牌',
  calcWinningDraw: '自摸食糊機會',
  calcWinningDrawHint: '此機會只計算自摸時能達到起糊番數的未見牌。',
  calcPayoutLabel: '勝方得分',
  calcNoWaitsHint: '向聽數表示距離叫糊還有幾步。0 向聽即已叫糊，只差一隻牌就可以完成牌型。',
  calcUkeireUnit: '隻進張',
  replaysFilterModeAll: '全部模式',
  replaysFilterModeOnline: '線上',
  replaysFilterModeSolo: '單人',
  replaysFilterModeLan: '區域網',
  replaysFilterFaanAny: '不限番數',
  replaysFilterFaan3: '3 番+',
  replaysFilterFaan6: '6 番+',
  calcCopyLink: '複製連結',
  calcLinkCopied: '已複製連結',
  calcWinningTileBadge: '食糊牌',
  openInCalculator: '於計番機開啟',
  tryInCalculator: '用計番機試算',
  scoringSearchPlaceholder: '搜尋番種（中文、英文、拼音）…',
  scoringSearchEmpty: '找不到符合條件的番種。',
  scoringClearSearch: '清除搜尋',
  scoringShowExtended: '顯示擴展港式番種',
  calcDecompositionTitle: '食糊牌組拆解',
  calcGroupPair: '對子（眼）',
  calcSevenPairs: '七對子',
  calcThirteenOrphans: '十三幺',
  calcStructureTitle: '手牌結構拆解',
  calcStructureGroups: '已成面子',
  calcStructurePairs: '對子',
  calcStructureTaatsu: '搭子',
  calcStructureIsolated: '孤張',
  replaysDownloadJson: '下載 JSON',
  tilesScoringSectionTitle: '港式計番速查',
  replayOpponentPressure: '對手叫糊壓力',
  replayTenpaiLikelihood: '估計叫糊',
  replaysDownloadFile: '下載 .json',
  replayOptions: '回放選項',
  replayExport: '複製回放 JSON',
  replayShare: '分享連結',
  replayDelete: '刪除回放',
  replaysSaveCopy: '儲存副本',
  replaysDownloadedToast: '已開始下載回放',
  compareWhyOptimalTitle: '為何最佳捨牌更優勝？',
  compareOptimalLabel: '最佳',
  compareYourPickLabel: '你的選擇',
  compareActualPlayLabel: '實戰打出',
  compareShantenCol: '向聽',
  compareUkeireCol: '未見',
  compareDangerCol: '危險',
  replaysImportJsonFile: '匯入 .json 檔案',
  compareNextDrawLabel: '下巡進張率',
  calcNextDrawProbTitle: '下巡進張機率',
  calcWhatIfDiscardPrefix: '若打出',
  calcLiveDrawsHint: '機率按未現身的牌中，有幾多隻可以令手牌更接近食糊計算。',
  calcImprovingDrawsLabel: '主要有效進張',
  calcWinDrawBadge: '食糊',
  calcWhatIfHint: '向聽數表示距離叫糊還有幾步。選擇要打出的牌，查看下一巡的有效進張。',
  replaysImportEmptyError: '所選回放檔案為空。',
  replaysImportTooLargeError: '回放檔案超過 100 MB 匯入上限。',
  scoreRuleExplainHint: '點選任意番種可查看規則說明。',
  puzzleExploreInCalculator: '於計番機研究',
  scoreTheHandChallenge: '計番測驗',
  puzzleScoreQuizTitle: '計番測驗（這手牌幾多番？）',
  puzzleScoreQuizSubtitle: '觀察食糊牌型及門圈風條件，選出正確的港式麻雀總番數。',
  puzzleScoreQuizCorrect: '完全正確！',
  puzzleScoreQuizWrongPrefix: '正確番數：',
  replaysImportCorruptCompactError: '壓縮回放檔案已損毀或格式無效。',
  replayNotSavedNotice: '儲存空間已滿或被封鎖，剛才那場對局的回放未能儲存。刪除舊回放可騰出空間。',
  replayPartlySavedNotice:
    '儲存空間已滿，剛才那場對局的回放只保留到上次儲存為止。刪除舊回放可騰出空間。',
  calcSituationalLabel: '特殊條件',
  calcLastTile: '海底 / 河底',
  calcRobbingKong: '搶槓',
  calcKongReplacement: '槓上開花',
  calcDoubleKong: '槓上槓（2×）',
  calcOpeningWin: '開局即糊',
  calcOpeningWinNone: '否',
  calcHandUpgradesTitle: '推薦換一隻牌',
  calcHandUpgradesHint: '替換一隻牌以減少向聽數或直接叫糊。',
  calcUpgradeDrop: '換出',
  calcUpgradeDraw: '換入',
  calcUpgradeTenpaiBadge: '即叫糊！',
  calcUpgradeTrySwap: '試換',
  tenpaiGradeElite: '頂級叫糊',
  tenpaiGradeStrong: '強勢叫糊',
  tenpaiGradePlayable: '可戰叫糊',
  tenpaiGradeWeak: '弱叫糊',
  tenpaiGradeDead: '絕張叫糊',
  tenpaiCalloutNoLive: '所有食糊牌都已可見，建議改叫其他牌或防守。',
  tenpaiCalloutBelowMin: '目前未見的食糊牌均未達起糊番數。',
  tenpaiCalloutHasDead: '所聽的牌有部分已絕張（0 隻未見）。',
  tenpaiCalloutPartialScorable: '所聽的牌只有部分符合起糊番數。',
  tenpaiOutsUnit: '隻未見',
  replaysCommunityCountPrefix: '已顯示',
  replaysCommunityCountOf: '/',
  replaysCommunityLoadMore: '載入更多',
  replaysCommunityLoadingMore: '載入更多中…',
  compareWhyOptimalClaimTitle: '為何這個選擇更好？',
  compareConcealedLabel: '門前清',
  compareOpenLabel: '副露',
  compareWinBadge: '食糊',
  roomPreviewOpen: '可加入',
  roomPreviewInProgress: '對局中',
  roomPreviewHostFallback: '房間',
  learnCtaStart: '學習麻雀',
  learnCtaContinue: '繼續學習',
  learnCtaNoChinese: '零基礎入門',
  learnCtaShortSteps: '個精簡步驟',
  learnCtaStepsDone: '步驟完成',
  courseSummaryEyebrow: '課程總結',
  courseCompleteTitle: '課程完成',
  courseReadyTitle: '準備好實戰了嗎？',
  courseCompleteBody: '你已完成新手入門課程的全部步驟，馬上在指導牌局中實戰演練吧。',
  courseAllChaptersDone: '全部 6 章測驗均已答對',
  courseContinueUnfinished: '繼續未完成步驟 →',
  coursePlayGuidedHand: '開始指導牌局',
  courseReviewCourse: '重溫課程',
  courseBackToLobby: '返回大廳',
  courseWhatsNextEyebrow: '下一步練習',
  courseNextPuzzleDesc: '透過每日 4 項挑戰，練習捨牌、叫糊判斷、上碰槓及港式計番。',
  courseNextCalculatorDesc: '自由組合 13 或 14 隻牌，即時測試向聽數、叫糊隻數與港式番數。',
  replaysSortFaan: '最高番數',
  replayHighlightsTitle: '精彩時刻',
  replayHighlightBigHand: '大牌食糊',
  replayHighlightClutchWin: '關鍵食糊',
  replayHighlightTenpaiRace: '多方叫糊',
  replayHighlightTurningPoint: '關鍵轉折',
  replayHighlightBoldFold: '果斷棄糊',
  quickMatchErrNetworkUnavailable: '這部裝置沒有網絡連線。',
  quickMatchErrInvalidServerUrl: '對局伺服器網址無效。',
  quickMatchErrUnsupported: '這個伺服器未支援快速配對。',
  quickMatchErrRateLimited: '要求太頻密，請稍後再試。',
  quickMatchErrServerError: (status) => `對局伺服器傳回錯誤（${status}）。`,
  quickMatchErrInvalidMatchCode: '伺服器傳回的房號無效。',
  quickMatchErrTimeout: '快速配對逾時，請再試一次。',
  quickMatchErrUnreachable: '無法連接對局伺服器，請檢查網絡連線。',
  quickMatchErrAborted: '已取消快速配對。',
};

const ZH_HANS: MessageCatalog = {
  back: '返回',
  matchTitle: '对局',
  pageNotFound: '找不到这个页面',
  pageNotFoundHint: '请检查链接，或返回大厅开局、练习或观看回放。',
  howToPlayGuide: '玩法指南',
  scoringGuide: '计番指南',
  onlineMatch: '联机对战',
  onlineSubtitle: '与好友在线开局',
  practiceVsBots: '单人练习',
  practiceSubtitle: '单机离线 · 人机对战',
  tutorial: '新手教程',
  lanOffline: '局域网 / 离线',
  lanSubtitle: '同 Wi-Fi 局域网联机',
  hostLeftNotice: '房主已离开，对局结束。',
  replays: '对局回放',
  replaysSubtitle: '回看已保存的对局记录',
  joinMatch: '加入对局',
  createNewMatch: '创建对局',
  browseOpenLobbies: '浏览房间',
  quickMatch: '快速匹配',
  playVsBots: '开始人机练习',
  resumeMatch: '继续对局',
  joinLanMatch: '加入局域网对局',
  hostLanMatch: '创建局域网房间',
  openLibrary: '打开回放库',
  matchCode: '房间号',
  findingMatch: '匹配中…',
  create: '创建',
  browse: '浏览',
  inviteReady: (code) => `已收到房间 ${code} 的邀请，点击“加入对局”。`,
  inviteReadyShort: (code) => `已收到房间 ${code} 的邀请，点击“加入对局”。`,
  practiceIntro: '开局前可在等候室设置三位对手的水平。',
  threeBots: { lead: '三个电脑：', comma: '、', and: '和', end: '。离线也能玩。' },
  vsBotsOffline: '对电脑 · 离线',
  sameWifi: '同一 Wi-Fi',
  sameWifiNoAccounts: '同一 Wi-Fi · 免注册',
  lanIntro: '在本机创建房间，将网址和房间号分享给同一 Wi-Fi 的好友。',
  lanIntroGuest: '输入房主的网址和房间号即可加入。如需在浏览器中开局，请在“联机对战”中创建房间。',
  lanOfflineHint: '请与房主连接同一 Wi-Fi，无需上网或注册。',
  startingHost: '正在创建房间…',
  lanNoAddress: '找不到局域网地址，请检查是否已连接 Wi-Fi。',
  lanStartFailed: (reason) => `无法启动本机服务器：${reason}`,
  savedReplays: (replays) =>
    replays === 0
      ? '还没有回放。在对局菜单中点击“保存回放”，或开启自动保存。'
      : `已保存 ${replays} 个回放。可逐步重温每一局，查看各家的手牌。`,
  appEyebrow: '香港麻将',
  appTagline: '136 张牌 · 与好友开局，或单人练习',
  displayName: '显示名称',
  editDisplayName: '更改显示名称',
  doneEditingName: '完成更改显示名称',
  edit: '更改',
  done: '完成',
  soundCredit: (site) => `音效：${site}`,
  assetCredit: '牌面与桌布由程序绘制 · 开放源代码',
  joinLanPick: '在下方选择附近的房主，或自行粘贴房主的网址和房间号。',
  joinLanPaste: '向房主索取网址和房间号，然后粘贴到下方。',
  hostUrl: '房主网址',
  nearbyHosts: '附近的房主',
  scanningHosts: '正在搜索局域网…暂未找到。',
  pickHost: (name) => `选择房主 ${name}`,
  settings: '设置',
  stats: '战绩',
  tileReference: '牌面图鉴',
  settingsTitle: '设置',
  sectionRenderer: '牌桌画面',
  sectionQuality: '画质',
  sectionFelt: '桌布',
  sectionTileBack: '牌背',
  sectionLanguage: '语言与术语',
  sectionBehaviour: '操作与音效',
  oneHandedPlay: '单手操作',
  oneHandedPlayHint: '适用于竖向握持的手机。主要按钮会移到所选拇指容易按到的位置。',
  thumbSideLabels: { off: '关闭', left: '左手', right: '右手' },
  languageLabel: '显示语言',
  terminologyLabel: '吃碰杠叫法',
  terminologyHint: '切换普通话（吃 / 碰 / 杠 / 和）或粤语（上 / 碰 / 杠 / 食糊）。',
  soundEffects: '音效',
  soundEffectsHint: '打牌、吃碰杠、掷骰与洗牌音效。',
  animations: '动画效果',
  animationsHint: '关闭以减少动态效果（始终遵循系统减少动态偏好）。',
  discardHint: '出牌提示',
  discardHintHint: '轮到你出牌时高亮推荐舍牌。',
  confirmDiscard: '双击确认出牌',
  confirmDiscardHint: '单击选中并抬起牌，再次点击打出。',
  tileAssist: '角标与高对比牌面',
  tileAssistHint: '在牌角显示 1M–9S、E/S/W/N、C/F/B 标记并增强对比度。',
  autoRecordReplays: '自动保存回放',
  menuTitle: '菜单',
  menuSettingsHint: '牌桌画面、桌布、牌背、语言与操作设置',
  menuGameLog: '牌局记录',
  menuGameLogHint: '查看最近的摸牌、出牌与吃碰杠',
  menuTileReference: '牌面图鉴',
  menuTileReferenceHint: '万、筒、索、风牌与箭牌对照',
  menuScoringRules: '计番规则',
  menuScoringRulesHint: '港式麻将番种与示例',
  menuLeaveMatch: '离开对局',
  menuLeaveMatchHint: '返回主大厅',
  confirmLeaveMatchTitle: '离开当前对局？',
  confirmLeaveMatchBody: '当前仍有进行中的对局，现在离开将会放弃这局牌。',
  confirmLeaveMatchStay: '留下',
  confirmLeaveMatchConfirm: '离开对局',
  youWin: '你和牌了！',
  winsSuffix: '和牌！',
  drawnWallEmpty: '流局 — 牌墙已空',
  startNextHand: '开始下一局',
  viewBreakdown: '查看番种明细',
  personalStatsTitle: '个人战绩',
  statsHands: '总盘数',
  statsWinRate: '胜率',
  statsWins: '胜盘',
  statsDraws: '流局',
  statsStreak: '连胜',
  statsHighestFaan: '最高番数',
  statsYakuCollection: '番种收集',
  statsReset: '重置战绩',
  statsResetLabel: '重置个人战绩',
  statsResetConfirm: '确认重置个人战绩',
  statsSelfDraws: (wins) => `自摸 ${wins} 次`,
  statsBest: (streak) => `最长 ${streak}`,
  statsAverage: (faan) => `平均 ${faan}`,
  dailyPuzzle: '每日一题',
  dailyPuzzleSubtitle: '每日练习舍牌与听牌判断',
  bestDiscardChallenge: '最佳舍牌',
  findWaitsChallenge: '找出所有听牌',
  randomPractice: '随机练习',
  replayReview: '对局复盘',
  guessMyMove: '猜猜我会打哪张',
  tenpaiPreviewTitle: '听牌番数预览',
  matchSummaryTitle: '最终排名',
  extendedYakuLabel: '扩展港式番种',
  extendedYakuHint: '启用三暗刻、一条龙、全求人与无字。',
  practiceHints: '单人练习教练提示',
  practiceHintsHint: '仅在单人练习轮到你时显示推荐舍牌、向听数与有效进张。',
  practiceHintTitle: '牌局教练',
  dismiss: '关闭',
  rulePresetsLabel: '快速预设',
  presetCasual: '休闲 0 番',
  presetClassic3Faan: '经典 3 番',
  presetCompetitiveEast: '竞技东风圈',
  presetFull4Wind: '完整四风圈',
  replaysTabLocal: '本地回放',
  replaysTabCommunity: '社区精选',
  replaysSortRecent: '最新分享',
  replaysSortViews: '最多观看',
  replaysCommunityEmpty: '暂无社区分享回放 — 可从本地回放分享第一局！',
  replaysCommunityOffline: '暂时无法连接社区回放',
  replaysCommunitySubtitle: '社区玩家分享的对局回放',
  resetFilters: '清除筛选',
  replaysFilterModeLabel: '模式',
  replaysFilterFaanLabel: '最低番数',
  replaysCommunitySearchPlaceholder: '搜索社区回放…',
  replaysViewsSuffix: '次观看',
  puzzleBrand: '港式麻将',
  puzzleClub: '入门',
  puzzleParlor: '进阶',
  puzzleMaster: '大师',
  puzzleShare: '分享今日成绩',
  puzzleShareManual: '请手动复制以下成绩。',
  puzzleSweep: '今日全胜',
  puzzleSolved: '已解答',
  puzzleChallenges: '今日四题',
  puzzlePractice: '练习题',
  puzzleUnranked: '不影响连续天数',
  puzzleChooseChallenge: '选择题目',
  puzzleMode: '题目模式',
  puzzleDaily: '每日',
  puzzleTraining: '练习',
  puzzleStreak: '连续天数',
  puzzleBest: '最高',
  puzzleClose: '差一点',
  puzzleMissed: '未答对',
  puzzleOptimalCall: '最佳选择：',
  puzzleBestCall: '最佳选择是',
  puzzleDiscard: '打出',
  puzzleWait: '听牌',
  puzzleHonors: '字牌',
  puzzleLive: '张未见',
  puzzleMin: '起和',
  puzzleWall: '牌墙余牌',
  puzzleRound: '圈风',
  puzzleSeat: '门风',
  puzzleSelected: '已选',
  puzzleNotSelected: '未选',
  puzzleTenpai: '听牌',
  puzzleRetry: '再试一次',
  puzzleNextDaily: '下一道每日挑战',
  puzzleDiscardNote: '先减少向听数，再保留最多有效进张。',
  puzzleClaimWin: '这张舍牌可以直接和牌。',
  puzzleClaimPass: '保持门清，保留足够番数的机会。',
  puzzleClaimPassKong: '手上三张已经计番，开杠只会破坏门清，白白少一番。',
  puzzleClaimPeng: '碰出有价值的刻子，加快成手。',
  puzzleClaimChi: '吃牌组成顺子，加快成手。',
  puzzleClaimGang: '你已经有副露，开杠没有损失，还能多补一张牌，有机会立即和牌。',
  puzzleBestDiscardTitle: '最佳舍牌（14 张）',
  puzzleBestDiscardSubtitle: '点击你要打出的牌，追求最少向听数与最多有效进张。',
  puzzleFindWaitsTitle: '找出所有听牌（13 张 · 听牌）',
  puzzleFindWaitsSubtitle: '当前手牌已听牌，请在下方选出所有和牌后核对答案。',
  puzzleCheckWaits: '核对听牌',
  puzzleNextRandom: '下一题随机练习',
  puzzleBackToLobby: '大厅',
  puzzleTodaySolved: '今日已完成',
  reviewAccuracy: '决策准确率',
  reviewKeyMoments: '关键转折',
  reviewNoMistakes: '该座位未发现明显失误。',
  reviewHandHidden: '此回放未显示其手牌，不作评分。',
  reviewPractice: '练习',
  reviewHide: '收起',
  reviewNextDecision: '下一个决策 →',
  tenpaiLiveTiles: '未见和牌',
  tenpaiTableMin: '起和番数',
  tenpaiQualifies: '符合起和',
  tenpaiDead: '已绝张（0 张未见）',
  podiumBackToTable: '返回牌桌',
  claimOrPassChallenge: '吃碰杠或过',
  puzzleClaimOrPassTitle: '吃碰杠决策（13 张 + 对手舍牌）',
  puzzleClaimOrPassSubtitle: '对手刚打出高亮牌，请判断该吃、碰、杠还是过。',
  reviewAllSeats: '全场准确率',
  podiumRematch: '再来一局',
  lobbyFilterOpenSeats: '有空位',
  lobbyFilterAllFaan: '不限番数',
  lobbyFilterAllLengths: '全部长度',
  makeHost: '设为房主',
  kickedNotice: '你已被房主移出房间。',
  roomExpiredNotice: '房间因无人游玩而关闭。',
  keyboardShortcuts: '键盘快捷键',
  keyboardShortcutsHint: '查看对局与回放的键盘快捷操作。',
  shortcutsMatchSection: '对局快捷键',
  shortcutsReplaySection: '回放控制',
  waitShapeLabel: '听牌形态',
  waitingForGame: '等待对局开始…',
  connecting: '正在连接…',
  connectingTo: '正在连接到',
  reconnecting: '正在重新连接…',
  connectionLost: '连接已断开',
  reconnect: '重新连接',
  retryNow: '立即重试',
  tryAgain: '再试一次',
  playHere: '在此继续',
  refreshNow: '刷新',
  backToMainMenu: '返回大厅',
  noActiveMatch: '没有进行中的对局',
  noActiveMatchHint: '这场对局已结束，或链接信息不足，无法恢复。请返回大厅开始新对局。',
  serverUnreachable: '无法连接对局服务器。',
  serverUnreachableHint: '请检查网络连接，然后重试。',
  joinRefused: '无法加入对局',
  refusedSuperseded: '此对局已在另一个窗口打开。',
  refusedSeatTaken:
    '你的座位仍在另一个窗口中使用。请先关闭该窗口；如果刚刚掉线，请稍等一分钟再试。',
  refusedRoomFull: '房间已满。',
  refusedAuth: '无法确认你在此房间的座位，请重新加入。',
  refusedMatchCode: '房间号无效，请检查后重试。',
  refusedVersion: '应用需要更新后才能加入此对局。',
  refusedOther: '服务器拒绝了这次连接，请稍后再试。',
  skillDrillsMode: '专项训练',
  skillDrillsSolved: '题完成',
  skillDrillsNext: '下一题训练',
  skillDrillsOpponentTable: '警戒对手桌面',
  skillDrillsOpponentMelds: '已副露面子',
  skillDrillsOpponentDiscards: '较安全的熟张',
  reviewOpeningEfficiency: '起手牌效基准',
  reviewAlreadyTenpai: '起手已听牌',
  reviewDrawsToTenpai: '巡达听牌',
  reviewWinInDraws: '巡和牌',
  reviewTenpaiUnreached: '未达听牌',
  browseRefresh: '刷新',
  browseJoin: '加入',
  browseWatch: '观战',
  browseLengthEndless: '不限局',
  browseLengthEast: '东风圈',
  browseLengthFull: '四风圈',
  browseNoMatch: '没有符合筛选条件的对局。',
  browseIntro: '以下是有真人房主的联机对局。点击“加入”入座，或点击“观战”旁观。',
  browseUnreachable: '无法加载公开房间',
  browseUnreachableHint: '请刷新重试，或返回大厅直接输入房间号加入对局。',
  browseLoading: '加载中…',
  browseEmpty: '暂时没有公开房间。你可以在“联机对战”中自行创建，或稍后刷新。',
  browseNoHost: '（没有房主）',
  browsePlaying: '对局中',
  browseExtended: '扩展番种',
  browseSeats: ({ humans, bots, open, faanMin }) =>
    [
      `${humans} 位玩家`,
      ...(bots > 0 ? [`${bots} 个电脑`] : []),
      open > 0 ? `${open} 个空位` : '已满',
      `${faanMin} 番起和`,
    ].join(' · '),
  podiumFullMatchComplete: '四风圈对局结束',
  podiumEastMatchComplete: '东风圈对局结束',
  podiumMatchSummary: '对局结算',
  statsSavedLocallyHint: '保存在本机设备，包含单人、联机与局域网对局（不含教程）。',
  statsConfirmErase: '确定清除所有本机战绩与番种记录？',
  cancel: '取消',
  reset: '重置',
  tenpaiLeftSuffix: '张未见',
  tenpaiFaanUnit: '番',
  reviewGuessHint: '先点击你要打出的牌，再揭晓实际对局选择。',
  reviewJumpToNextDecision: '跳到下一个决策 →',
  reviewJump: '跳转 →',
  puzzleOpponentDiscarded: '对手舍牌',
  puzzleYourSets: '你的副露',
  puzzleTopCandidates: '最佳候选',
  dvrLive: '直播',
  dvrJumpToLive: '回到直播',
  dvrStepBack: '后退一回合',
  dvrStepForward: '前进一回合',
  replayDangerMap: '危险热图',
  replayDangerCurrentDiscard: '最新舍牌',
  replayDangerHighRisk: '高危生张',
  replayDangerSafest: '最安全牌',
  replayDangerNoThreats: '这一步暂无明显对手听牌威胁。',
  replayDangerThreatsLabel: '警戒对象',
  coachingAimPrefix: '目标番种',
  lobbyLiveOpen: '公开房',
  lobbyLivePlaying: '人对局中',
  lobbyLiveWatching: '人观战',
  learnBeginnerCourse: '新手入门课程',
  learnChapters: '章节',
  learnTiles: '牌面',
  learnSummary: '总结',
  learnBack: '‹ 上一步',
  learnContinue: '继续 →',
  learnFinish: '完成 →',
  learnContinueLabel: '继续',
  learnFinishLabel: '完成课程',
  learnPreviousStep: '上一步',
  learnChapter: (chapter) => `第 ${chapter} 章`,
  learnStep: (step, title, done) => `步骤 ${step} ${title}${done ? '，已完成' : ''}`,
  learnSummaryStep: '总结与指导牌局',
  learnSummaryLabel: '课程总结与指导牌局',
  learnNextUnfinished: (title) => `前往下一个未完成的步骤：${title}`,
  learnPairOf: (tile) => `一对${tile}`,
  learnWaitShapes: ['两面听', '嵌张', '边张'],
  learnHonorShort: { E: '东风', S: '南风', W: '西风', N: '北风', Z: '红中', F: '发财', B: '白板' },
  learnCorrect: '回答正确',
  learnTryAgain: '再试一次 — 选择其他选项',
  tilesLookup: '图鉴查询',
  tilesPocketCard: '随身速查卡',
  tilesAll: '全部',
  tilesPhysicalSummary: '共 34 种牌面 · 各 4 张 · 点击放大查看。',
  tilesFamilyMan: '万子',
  tilesFamilyPin: '筒子',
  tilesFamilySou: '索子',
  tilesFamilyWinds: '风牌',
  tilesFamilyDragons: '箭牌',
  reviewMatchBreakdown: '多局总览',
  reviewOverall: '全场总准确率',
  reviewAvgEfficiency: '平均听牌巡数',
  reviewBiggestTurningPoint: '全场最大转折点',
  handCalculator: '牌型计番器',
  handCalculatorSubtitle: '自由组合 13 或 14 张牌，实时查看向听数、听牌与港式番数。',
  calcPresetsLabel: '快速示例',
  calcExampleWaiting: '找出听牌',
  calcExampleDiscard: '最佳出牌',
  calcScoringOptions: '计番设置',
  calcJumpHand: '手牌',
  resultLabel: '结果',
  calcJumpTiles: '选牌',
  calcJumpRules: '计番',
  calcNotationLabel: '牌型简写',
  calcNotationPlaceholder: '例：123m 456p 789s EE ZZ 或 [123m]',
  calcCopyNotation: '复制牌型',
  calcCopied: '已复制',
  calcCopyFailed: '复制失败',
  calcCopyManualLabel: '无法自动复制，请手动选取复制：',
  calcClear: '清空',
  calcHandLabel: '当前手牌',
  calcEmptyHandHint: '点击麻将牌、选择示例，或输入如 123m 456p 789s EE ZZ。',
  calcTooManyTiles: '一手牌最多 14 张（杠算 3 张），请移除多余的牌。',
  calcTapToRemoveHint: '点击暗牌可移除。',
  calcAddTile: (tile) => `加入一张${tile}`,
  calcRemoveTile: (tile) => `移除一张${tile}`,
  calcRemoveWinningTile: (tile) => `移除和牌张：${tile}`,
  calcSelfDraw: '自摸',
  calcWinMethod: '和牌方式',
  calcEmptyResult: '输入 13 张牌查看听牌，或输入 14 张牌计番或比较出牌。',
  calcRon: '点炮',
  calcSeatWind: '门风',
  calcPrevailingWind: '圈风',
  calcExtendedYaku: '扩展港式番种',
  calcHkExponential: '港式每番翻倍',
  calcFaanMin: '起和番数',
  calcFaanCap: '封顶番数',
  calcNoFaanCap: '不封顶',
  calcPaletteLabel: '选牌盘（点击加入）',
  calcPaletteDisabledError: '请先修正或清空牌型错误，再点击加牌。',
  calcPaletteDisabledFull: '已达 14 张上限，点击手牌即可移除。',
  calcModeWin: '和牌牌型',
  calcModeWaiting: '13 张手牌',
  calcModeDiscard: '14 张牌 · 选择出牌',
  calcShantenLabel: '向听数',
  calcTenpaiLabel: '听牌（0 向听）',
  calcWaitsLabel: '听牌列表',
  calcWaitShapeAlso: (shape) => `也可看作：${shape}`,
  calcBestDiscardsLabel: '推荐出牌',
  calcYakuTargetsLabel: '目标番种',
  calcMeetsMinFaan: '达到起和番',
  calcBelowMinFaan: '未达起和番',
  tenpaiSelfDrawOnly: '仅可自摸',
  tenpaiDiscardOnly: '只能和他人打出的牌',
  tenpaiRestricted: '部分符合起和',
  tenpaiMixedMethods: '和牌方式视牌而定',
  calcShapeWaits: '能完成牌型的牌',
  calcWinningDraw: '自摸和牌概率',
  calcWinningDrawHint: '此概率只计算自摸时能达到起和番数的未见牌。',
  calcPayoutLabel: '胜方得分',
  calcNoWaitsHint: '向听数表示距离听牌还有几步。0 向听即已听牌，只差一张牌就可以完成牌型。',
  calcUkeireUnit: '张进张',
  replaysFilterModeAll: '全部模式',
  replaysFilterModeOnline: '联机',
  replaysFilterModeSolo: '单人',
  replaysFilterModeLan: '局域网',
  replaysFilterFaanAny: '不限番数',
  replaysFilterFaan3: '3 番+',
  replaysFilterFaan6: '6 番+',
  calcCopyLink: '复制链接',
  calcLinkCopied: '已复制链接',
  calcWinningTileBadge: '和牌张',
  openInCalculator: '在计番器中打开',
  tryInCalculator: '用计番器试算',
  scoringSearchPlaceholder: '搜索番种（中文、英文、拼音）…',
  scoringSearchEmpty: '未找到匹配的番种。',
  scoringClearSearch: '清除搜索',
  scoringShowExtended: '显示扩展港式番种',
  calcDecompositionTitle: '和牌牌组拆解',
  calcGroupPair: '将牌（对子）',
  calcSevenPairs: '七对子',
  calcThirteenOrphans: '十三幺',
  calcStructureTitle: '手牌结构拆解',
  calcStructureGroups: '已成面子',
  calcStructurePairs: '对子',
  calcStructureTaatsu: '搭子',
  calcStructureIsolated: '孤张',
  replaysDownloadJson: '下载 JSON',
  tilesScoringSectionTitle: '港式计番速查',
  replayOpponentPressure: '对手听牌压力',
  replayTenpaiLikelihood: '听牌估计',
  replaysDownloadFile: '下载 .json',
  replayOptions: '回放选项',
  replayExport: '复制回放 JSON',
  replayShare: '分享链接',
  replayDelete: '删除回放',
  replaysSaveCopy: '保存副本',
  replaysDownloadedToast: '已开始下载回放',
  compareWhyOptimalTitle: '为何最优舍牌更好？',
  compareOptimalLabel: '最优',
  compareYourPickLabel: '你的选择',
  compareActualPlayLabel: '实战打出',
  compareShantenCol: '向听',
  compareUkeireCol: '未见',
  compareDangerCol: '危险',
  replaysImportJsonFile: '导入 .json 文件',
  compareNextDrawLabel: '下巡进张率',
  calcNextDrawProbTitle: '下巡进张概率',
  calcWhatIfDiscardPrefix: '若打出',
  calcLiveDrawsHint: '概率按未出现的牌中，有多少张能让手牌更接近和牌计算。',
  calcImprovingDrawsLabel: '主要有效进张',
  calcWinDrawBadge: '和牌',
  calcWhatIfHint: '向听数表示距离听牌还有几步。选择要打出的牌，查看下一巡的有效进张。',
  replaysImportEmptyError: '所选回放文件为空。',
  replaysImportTooLargeError: '回放文件超过 100 MB 导入上限。',
  scoreRuleExplainHint: '点击任意番种可查看规则说明。',
  puzzleExploreInCalculator: '在计番器中研究',
  scoreTheHandChallenge: '计番测验',
  puzzleScoreQuizTitle: '计番测验（这手牌多少番？）',
  puzzleScoreQuizSubtitle: '观察和牌牌型与圈风门风条件，选出准确的港式麻将总番数。',
  puzzleScoreQuizCorrect: '回答正确！',
  puzzleScoreQuizWrongPrefix: '正确番数：',
  replaysImportCorruptCompactError: '压缩回放文件已损坏或格式无效。',
  replayNotSavedNotice: '存储空间已满或被禁用，刚才那场对局的回放未能保存。删除旧回放可腾出空间。',
  replayPartlySavedNotice:
    '存储空间已满，刚才那场对局的回放只保留到上次保存为止。删除旧回放可腾出空间。',
  calcSituationalLabel: '特殊条件',
  calcLastTile: '海底 / 河底',
  calcRobbingKong: '抢杠',
  calcKongReplacement: '杠上开花',
  calcDoubleKong: '杠上杠（2×）',
  calcOpeningWin: '开局即和',
  calcOpeningWinNone: '否',
  calcHandUpgradesTitle: '推荐一牌换听',
  calcHandUpgradesHint: '替换一张牌以减少向听数或直接听牌。',
  calcUpgradeDrop: '换出',
  calcUpgradeDraw: '换入',
  calcUpgradeTenpaiBadge: '即听牌！',
  calcUpgradeTrySwap: '试换',
  tenpaiGradeElite: '顶级听牌',
  tenpaiGradeStrong: '强势听牌',
  tenpaiGradePlayable: '可战听牌',
  tenpaiGradeWeak: '弱听牌',
  tenpaiGradeDead: '死听',
  tenpaiCalloutNoLive: '所有和牌都已可见，建议改听或防守。',
  tenpaiCalloutBelowMin: '目前未见的和牌均未达起和番数。',
  tenpaiCalloutHasDead: '部分听牌已绝张（0 张未见）。',
  tenpaiCalloutPartialScorable: '仅部分听牌符合起和番数。',
  tenpaiOutsUnit: '张未见',
  replaysCommunityCountPrefix: '已显示',
  replaysCommunityCountOf: '/',
  replaysCommunityLoadMore: '加载更多',
  replaysCommunityLoadingMore: '正在加载更多…',
  compareWhyOptimalClaimTitle: '为何这个选择更好？',
  compareConcealedLabel: '门前清',
  compareOpenLabel: '副露',
  compareWinBadge: '和牌',
  roomPreviewOpen: '可加入',
  roomPreviewInProgress: '对局中',
  roomPreviewHostFallback: '房间',
  learnCtaStart: '学习麻将',
  learnCtaContinue: '继续学习',
  learnCtaNoChinese: '零基础入门',
  learnCtaShortSteps: '个精简步骤',
  learnCtaStepsDone: '步骤完成',
  courseSummaryEyebrow: '课程总结',
  courseCompleteTitle: '课程完成',
  courseReadyTitle: '准备好实战了吗？',
  courseCompleteBody: '你已完成新手入门课程的全部步骤，马上在指导牌局中实战演练吧。',
  courseAllChaptersDone: '全部 6 章测验均已答对',
  courseContinueUnfinished: '继续未完成步骤 →',
  coursePlayGuidedHand: '开始指导牌局',
  courseReviewCourse: '重温课程',
  courseBackToLobby: '返回大厅',
  courseWhatsNextEyebrow: '下一步练习',
  courseNextPuzzleDesc: '通过每日 4 项挑战，练习舍牌、听牌判断、吃碰杠与港式计番。',
  courseNextCalculatorDesc: '自由组合 13 或 14 张牌，实时测试向听数、听牌与港式番数。',
  replaysSortFaan: '最高番数',
  replayHighlightsTitle: '精彩时刻',
  replayHighlightBigHand: '大牌和牌',
  replayHighlightClutchWin: '关键和牌',
  replayHighlightTenpaiRace: '多方听牌',
  replayHighlightTurningPoint: '关键转折',
  replayHighlightBoldFold: '果断弃和',
  quickMatchErrNetworkUnavailable: '此设备没有网络连接。',
  quickMatchErrInvalidServerUrl: '对局服务器网址无效。',
  quickMatchErrUnsupported: '这个服务器还不支持快速匹配。',
  quickMatchErrRateLimited: '请求过于频繁，请稍后再试。',
  quickMatchErrServerError: (status) => `对局服务器返回错误（${status}）。`,
  quickMatchErrInvalidMatchCode: '服务器返回的房间号无效。',
  quickMatchErrTimeout: '快速匹配超时，请重试。',
  quickMatchErrUnreachable: '无法连接对局服务器，请检查网络连接。',
  quickMatchErrAborted: '已取消快速匹配。',
};

export const MESSAGES: Record<Locale, MessageCatalog> = {
  en: EN,
  'zh-HK': ZH_HK,
  'zh-Hans': ZH_HANS,
};

export interface ClaimTerm {
  glyph: string;
  label: string;
}

export interface ClaimTerms {
  chi: ClaimTerm;
  peng: ClaimTerm;
  gang: ClaimTerm;
  hu: ClaimTerm;
  pass: ClaimTerm;
}

export function resolveLocale(locale: unknown): Locale {
  return locale === 'en' || locale === 'zh-HK' || locale === 'zh-Hans' ? locale : 'en';
}

/**
 * Resolve claim button glyph + label for a given locale and terminology.
 * Default (`en`, `mandarin`) matches the legacy `ClaimBar` labels verbatim
 * (`吃/Chi`, `碰/Peng`, `槓/Gang`, `糊/Win`, `過/Pass`).
 * Invalid or corrupted locales safely fall back to English (`en`).
 */
export function claimTermsFor(locale: Locale, terminology: Terminology): ClaimTerms {
  const safeLocale = resolveLocale(locale);
  if (safeLocale === 'zh-HK') {
    const cantonese = terminology === 'cantonese';
    return {
      chi: { glyph: cantonese ? '上' : '吃', label: cantonese ? '上' : '吃' },
      peng: { glyph: '碰', label: '碰' },
      gang: { glyph: '槓', label: '槓' },
      hu: { glyph: cantonese ? '食糊' : '糊', label: cantonese ? '食糊' : '糊' },
      pass: { glyph: '過', label: '過' },
    };
  }

  if (safeLocale === 'zh-Hans') {
    const cantonese = terminology === 'cantonese';
    return {
      chi: { glyph: cantonese ? '上' : '吃', label: cantonese ? '上' : '吃' },
      peng: { glyph: '碰', label: '碰' },
      gang: { glyph: '杠', label: '杠' },
      hu: { glyph: cantonese ? '食糊' : '和', label: cantonese ? '食糊' : '和' },
      pass: { glyph: '过', label: '过' },
    };
  }

  // en (and safe fallback for any unknown/corrupted locale)
  if (terminology === 'cantonese') {
    return {
      chi: { glyph: '上', label: 'Sheung' },
      peng: { glyph: '碰', label: 'Pung' },
      gang: { glyph: '槓', label: 'Kong' },
      hu: { glyph: '食糊', label: 'Sik Wu' },
      pass: { glyph: '過', label: 'Pass' },
    };
  }
  return {
    chi: { glyph: '吃', label: 'Chi' },
    peng: { glyph: '碰', label: 'Peng' },
    gang: { glyph: '槓', label: 'Gang' },
    hu: { glyph: '糊', label: 'Win' },
    pass: { glyph: '過', label: 'Pass' },
  };
}

export function getMessages(locale: Locale): MessageCatalog {
  return MESSAGES[resolveLocale(locale)] ?? EN;
}

/** Map a typed Quick Match error code (+ optional HTTP status) into the active locale. */
export function quickMatchErrorText(
  errorCode: QuickMatchErrorCode,
  locale: Locale,
  status?: number,
): string {
  const t = getMessages(locale);
  switch (errorCode) {
    case 'network_unavailable':
      return t.quickMatchErrNetworkUnavailable;
    case 'invalid_server_url':
      return t.quickMatchErrInvalidServerUrl;
    case 'unsupported':
      return t.quickMatchErrUnsupported;
    case 'rate_limited':
      return t.quickMatchErrRateLimited;
    case 'server_error':
      return t.quickMatchErrServerError(status ?? 500);
    case 'invalid_match_code':
      return t.quickMatchErrInvalidMatchCode;
    case 'timeout':
      return t.quickMatchErrTimeout;
    case 'aborted':
      return t.quickMatchErrAborted;
    case 'unreachable':
      return t.quickMatchErrUnreachable;
  }
}

export interface I18n {
  locale: Locale;
  terminology: Terminology;
  t: MessageCatalog;
  /** Text of the waiting room, the table and the result. */
  m: MatchMessages;
  /** Text of the replay library, the replay players and the review. */
  r: ReplayMessages;
  claims: ClaimTerms;
}

export function i18nFor(locale: Locale, terminology: Terminology): I18n {
  const safeLocale = resolveLocale(locale);
  return {
    locale: safeLocale,
    terminology,
    t: getMessages(safeLocale),
    m: MATCH_MESSAGES[safeLocale] ?? MATCH_MESSAGES.en,
    r: REPLAY_MESSAGES[safeLocale] ?? REPLAY_MESSAGES.en,
    claims: claimTermsFor(safeLocale, terminology),
  };
}

export function useI18n(): I18n {
  const locale = useGame((s) => s.settings.locale);
  const terminology = useGame((s) => s.settings.terminology);
  return i18nFor(locale, terminology);
}
