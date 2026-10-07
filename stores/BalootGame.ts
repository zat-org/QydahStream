import { defineStore } from "pinia";
import type { GameDataI, GameI, IStatics, SakkaI } from "~/models/game";
import type { BoardSettingsI } from "~/models/boardSettings";
import { interpret } from "xstate";
import {
  createGameConnection,
  parseEvents,
} from "~/utils/connection";
import { pushClientErrorFromUnknown } from "~/utils/client-error-log";
import { logTypeForGameEvents, pushLog } from "~/utils/firebase-logger";

/** Compact + useful fields for RTDB debug_logs (full sakkas can be huge). */
function gameSnapshotForLog(g: GameDataI | null | undefined) {
  if (!g) return null;
  const last = g.sakkas?.[g.sakkas.length - 1];
  return {
    id: g.id,
    state: g.state,
    usName: g.usName,
    themName: g.themName,
    usGameScore: g.usGameScore,
    themGameScore: g.themGameScore,
    winner: g.winner ?? null,
    sakkaCount: g.sakkas?.length ?? 0,
    lastSakka: last
      ? {
          id: last.id,
          usSakkaScore: last.usSakkaScore,
          themSakkaScore: last.themSakkaScore,
          isMashdoda: last.isMashdoda,
          moshtaraCount: last.moshtaras?.length ?? 0,
          moshtaraStates: last.moshtaras?.map((m) => m.state) ?? [],
        }
      : null,
  };
}

function machineStateValue(snapshotLike: { value?: unknown; toStrings?: () => string[] }) {
  try {
    if (typeof snapshotLike.toStrings === "function") {
      return snapshotLike.toStrings();
    }
  } catch {
    /* ignore */
  }
  return snapshotLike.value ?? null;
}

type BalootGameEvent =
  | "GameStarted"
  | "GameEnded"
  | "SakkaEnded"
  | "SakkaStarted"
  | "ScoreIncreased"
  | "ScoreDecreased"
  | "ScoreUpdated"
  | "NamesChanged"
  | "IsCurrentSakkaMashdodaChanged"
  | "MaxSakkaCountChanged"
  | "GameContinuedFromBack";
export const useMyBalootGameStore = defineStore("myBalootGameStore", () => {
  const balootSocket = useRuntimeConfig().public.BalootSocket;
  const gameConnection = createGameConnection(balootSocket, {
    withCredentials: true,
    autoReconnect: true,
    maxReconnectAttempts: 5,
  });

  const sakka_ended = ref(false);
  /** True while a newer hub snapshot is waiting until the stream returns to score.intro */
  const newGameFlag = ref(false);

  const statics = ref<IStatics>();
  const game = ref<GameDataI>()!;
  const boardSettings = ref<BoardSettingsI>()!;
  const newGame = ref<GameDataI>()!;

  let events: BalootGameEvent[] = [];

  const NEW_GAME_BUNDLE: BalootGameEvent[] = [
    "GameStarted",
    "NamesChanged",
    "MaxSakkaCountChanged",
    "IsCurrentSakkaMashdodaChanged",
    "SakkaStarted",
  ];

  const isNewGameBundle = (evs: BalootGameEvent[]) =>
    NEW_GAME_BUNDLE.every((e) => evs.includes(e));

  const resolveLogGameId = () =>
    newGame.value?.id || game.value?.id || undefined;

  const { gameMachine } = useNashraMachine();
  const gameService = interpret(gameMachine).start();
  const snapshot = ref(gameService.getSnapshot());

  /** End-of-match / sakka flow still playing — do not overwrite `game` with a queued snapshot. */
  const isFlowBusy = (state = snapshot.value) => {
    if (
      state.matches("detail") ||
      state.matches("statics") ||
      state.matches("winner") ||
      state.matches("score.outro")
    ) {
      return true;
    }
    const ctx = state.context as { ended?: boolean; sakkaended?: boolean };
    return ctx?.ended === true || ctx?.sakkaended === true;
  };

  /** Prevent subscribe → UPDATE_* → subscribe loops while dequeuing. */
  let applyingQueuedGame = false;

  /**
   * Dequeue: commit latest hub snapshot.
   * Only clear machine end flags when they are still true (avoids re-entry loop on score.intro).
   */
  const applyQueuedGame = () => {
    if (!newGame.value || applyingQueuedGame) return;
    applyingQueuedGame = true;
    try {
      game.value = newGame.value;
      newGameFlag.value = false;

      const ctx = snapshot.value.context as {
        ended?: boolean;
        sakkaended?: boolean;
      };
      if (ctx?.ended === true) {
        gameService.send({ type: "UPDATE_CONTEXT", ended: false });
      }
      if (ctx?.sakkaended === true) {
        gameService.send({ type: "UPDATE_ENDSAKKA", sakkaended: false });
      }
    } finally {
      applyingQueuedGame = false;
    }
  };

  /**
   * Queue size 1: always keep latest in `newGame`.
   * Apply only when idle on score.intro / score.main; otherwise wait for score.intro.
   */
  const enqueueOrApplyNewGame = () => {
    if (!newGame.value) return;
    if (isFlowBusy()) {
      newGameFlag.value = true;
      return;
    }
    if (
      snapshot.value.matches("score.intro") ||
      snapshot.value.matches("score.main")
    ) {
      applyQueuedGame();
      return;
    }
    newGameFlag.value = true;
  };

  gameService.subscribe((state) => {
    snapshot.value = state;

    // Dequeue when the current show finishes and we return to score.
    if (state.matches("score.intro")) {
      if (!newGame.value) return;
      applyQueuedGame();
    }
  });

  const joinGameGroup = async (): Promise<GameI | null> => {
    const route = useRoute();
    const player_table_id = route.params.id?.toString();
    const table_id = route.params.table_id?.toString();
    const tour_id = route.params.tour_id?.toString();

    try {
      let gameData: string;

      const hasTournamentParams = table_id != null || tour_id != null;
      if (hasTournamentParams) {
        const tournamentId = tour_id?.trim() ?? "";
        const tournamentTableId = table_id?.trim() ?? "";
        if (!tournamentId || !tournamentTableId) {
          console.warn("Missing required tournament route params", {
            table_id,
            tour_id,
          });
          return null;
        }
        // tournament table (GUID or other string ids — do not coerce to int)
        const { hasData, game } = await gameConnection.joinTournamentTableGroup(
          tournamentId,
          tournamentTableId,
        );
        gameData = game;
        if (!hasData) return null;
      } else {
        if (!player_table_id?.trim()) {
          console.warn("Missing board route param id");
          return null;
        }
        // board table
        const { hasData, game } =
          await gameConnection.joinBoardGroup(player_table_id);
        gameData = game;
        if (!hasData) return null;
      }

      if (gameData) {
        const parsed = JSON.parse(gameData) as GameI | GameDataI;

        // Tournament hub returns bare GameDataI; board returns GameI wrapper
        const isBareGameData =
          hasTournamentParams &&
          parsed != null &&
          typeof parsed === "object" &&
          "sakkas" in parsed &&
          !("gameData" in parsed);

        const parsedGame: GameI = isBareGameData
          ? {
              gameData: sakkaIsMashdoda(parsed as GameDataI) as GameDataI,
              boardSettings: boardSettings.value,
            }
          : {
              ...(parsed as GameI),
              gameData: sakkaIsMashdoda((parsed as GameI).gameData) as GameDataI,
            };

        void pushLog({
          type: "join",
          level: "info",
          message: "Joined baloot board group",
          game: "baloot",
          payload: {
            hasData: true,
            gameId: parsedGame.gameData?.id,
            tournamentBareGame: isBareGameData,
          },
        });
        return parsedGame;
      }
    } catch (error) {
      console.error("Failed to join game group:", error);
      if (import.meta.client) {
        pushClientErrorFromUnknown("baloot_store", error, {
          phase: "joinGameGroup",
        });
      }
      throw error;
    }

    void pushLog({
      type: "join",
      level: "warn",
      message: "Joined baloot group but no game data",
      game: "baloot",
    });
    return null;
  };

  const balootHubListenersAttached = ref(false);
  const setupBalootEventListenersOnce = () => {
    if (balootHubListenersAttached.value) return;
    const connection = gameConnection.rawConnection;
    connection.off("BalootGameStateChanged");
    connection.off("BalootBoardSettingsChanged");
    connection.on("BalootGameStateChanged", handleGameStateChanged);
    connection.on(
      "BalootBoardSettingsChanged",
      handleBalootBoardSettingsChanged,
    );
    balootHubListenersAttached.value = true;
  };

  const handleBalootBoardSettingsChanged = (_boardSettings: any) => {
    try {
      _boardSettings = JSON.parse(_boardSettings) as BoardSettingsI;
    } catch (error) {
      console.warn("Failed to parse board settings payload:", error);
      return;
    }

    // More detailed validation
    if (!_boardSettings) {
      console.warn("Board settings is null or undefined");
      return;
    }

    if (!_boardSettings.portrait) {
      console.warn("Board settings missing portrait property:", _boardSettings);
      return;
    }

    if (
      !_boardSettings.portrait.dimension ||
      !_boardSettings.portrait.scorePanel
    ) {
      console.warn(
        "Board settings missing required portrait properties:",
        _boardSettings.portrait,
      );
      return;
    }

    // Data is valid, update it
    console.log("Valid board settings received, updating...");
    boardSettings.value = _boardSettings;
  };
  const syncLastError = ref<string | null>(null);
  let syncInFlight: Promise<void> | null = null;

  async function syncBoardForCurrentRoute() {
    if (syncInFlight) return syncInFlight;

    syncInFlight = (async () => {
      syncLastError.value = null;
      try {
        await gameConnection.ensureConnected();
        setupBalootEventListenersOnce();
        const initialGame = await joinGameGroup();
        if (initialGame) {
          game.value = initialGame.gameData;
          boardSettings.value = initialGame.boardSettings;
        }
      } catch (error) {
        const msg =
          error instanceof Error
            ? error.message
            : "syncBoardForCurrentRoute failed";
        syncLastError.value = msg;
        console.error("Failed to sync baloot board:", error);
        if (import.meta.client) {
          pushClientErrorFromUnknown("baloot_store", error, {
            phase: "syncBoardForCurrentRoute",
          });
        }
        throw error;
      } finally {
        syncInFlight = null;
      }
    })();

    return syncInFlight;
  }

  // After SignalR auto/manual reconnect, re-join the group and pull latest snapshot.
  gameConnection.onReconnected(() => {
    console.log("Baloot hub reconnected — re-joining group + fetching latest data");
    void syncBoardForCurrentRoute().catch(() => {
      /* syncLastError already set */
    });
  });

  async function initializeConnection() {
    await syncBoardForCurrentRoute();
  }

  const resetState = () => {
    // Do not clear newGameFlag here — pending queue must survive hub messages mid-flow.
    sakka_ended.value = false;
  };

  const handleStateSpecificEvents = () => {
    const currentState = snapshot.value;

    if (currentState.matches("detail")) {
      handelDetail();
    } else if (currentState.matches("winner")) {
      handelWinner();
    } else if (currentState.matches("statics")) {
      handelStatics();
    } else if (currentState.matches("score")) {
      const onMain = currentState.matches("score.main");
      const onIntro = currentState.matches("score.intro");
      // intro + main + outro: apply data. Only main may start outro→detail.
      if (onMain || onIntro) {
        handelScore({ allowFlowTransitions: onMain });
      } else {
        handelScore({ allowFlowTransitions: false });
      }
    }
  };
  const handleSpecialEvents = () => {
    if (events.includes("SakkaEnded")) {
      // Keep ended sakka on `game` so detail/statics can finish; do not steal with a queued new match.
      if (!isNewGameBundle(events) && !events.includes("GameStarted")) {
        game.value = newGame.value;
      }
      handelSakkaEnded();
    }

    const isSakkaStartOnly =
      events.includes("SakkaStarted") &&
      !events.includes("ScoreIncreased") &&
      !events.includes("SakkaEnded");

    // New game / next sakka: queue while end-flow is busy; apply only when idle on score.
    if (isNewGameBundle(events) || events.includes("GameStarted")) {
      enqueueOrApplyNewGame();
    } else if (isSakkaStartOnly) {
      enqueueOrApplyNewGame();
    } else if (events.includes("SakkaStarted")) {
      console.log("Sakka started");
    }

    if (events.includes("GameEnded")) {
      // End-flow snapshot for winner — never skip for a pending new game in this message.
      if (!isNewGameBundle(events) && !events.includes("GameStarted")) {
        game.value = newGame.value;
      }
      handelGameEnded();
    }
    if (events.includes("NamesChanged") && events.length == 1) {
      // Don't paint new-match names onto the screen still showing the previous end flow.
      if (isFlowBusy() || newGameFlag.value) return;
      if (!game.value || !newGame.value) return;
      game.value.themName = newGame.value.themName;
      game.value.usName = newGame.value.usName;
      game.value.themPlayers = newGame.value.themPlayers;
      game.value.usPlayers = newGame.value.usPlayers;
    }
  };

  const handleGameStateChanged = (
    _events: any,
    _gamedata: any,
    _statics: any,
  ) => {
    try {
      resetState();

      // CRITICAL: Update snapshot to get current state machine state
      snapshot.value = gameService.getSnapshot();

      events = parseEvents<BalootGameEvent>(_events);

      const machineStateBefore = machineStateValue(snapshot.value);
      const gameBeforeSnap = gameSnapshotForLog(game.value);

      if (_statics) {
        try {
          statics.value = JSON.parse(_statics) as IStatics;
          console.log("Updated statistics:", statics.value);
        } catch (error) {
          console.error("Failed to parse game statistics:", error);
        }
      }

      try {
        const parsedNewGame = JSON.parse(_gamedata) as GameDataI;
        newGame.value = sakkaIsMashdoda(parsedNewGame) as GameDataI;
      } catch (error) {
        const parseError =
          error instanceof Error ? error.message : String(error);
        console.error("Failed to parse game data:", error);
        void pushLog({
          type: "error",
          level: "error",
          message: "BalootGameStateChanged: failed to parse _gamedata",
          game: "baloot",
          gameId: resolveLogGameId(),
          hubEvents: [...events],
          payload: {
            events,
            machineState: machineStateBefore,
            parseError,
          },
        });
        return;
      }

      // One lean log per hub message: event names + field changes (+ tiny score preview)
      void pushLog({
        type: logTypeForGameEvents(events),
        level: "info",
        message: `WS: ${events.join(", ") || "(none)"}`,
        game: "baloot",
        gameId: resolveLogGameId(),
        hubEvents: [...events],
        payload: {
          events,
          machineState: machineStateBefore,
          gameBefore: gameBeforeSnap,
          wsGame: gameSnapshotForLog(newGame.value),
          hasStatics: Boolean(_statics),
        },
      });

      handleStateSpecificEvents();

      handleSpecialEvents();
    } catch (error) {
      console.error("Error in handleGameStateChanged:", error);
      void pushLog({
        type: "error",
        level: "error",
        message: "BalootGameStateChanged: uncaught error",
        game: "baloot",
        gameId: resolveLogGameId(),
        payload: {
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
  };

  const sakkaIsMashdoda = (game: GameDataI): GameDataI => {
    if (!game?.sakkas || game.sakkas.length <= 0) return game;
    const lastSakka = game.sakkas[game.sakkas.length - 1];
    if (lastSakka.isMashdoda) {
      const dummy_moshtra = lastSakka.moshtaras.find((m) => m.id === 0);
      if (!dummy_moshtra) {
        lastSakka.usSakkaScore += 52;
        lastSakka.themSakkaScore += 52;
        lastSakka.moshtaras.unshift({
          id: 0,
          usAbnat: 52,
          themAbnat: 52,
          state: "Ended",
          advancedDetails: {
            moshtara: "50-50",
            selectedMoshtaraOwner: "Us",
          },
          startedAt: "",
          endedAt: "",
          pausingIntervals: [],
          isMoshtaraSucceeded: null,
          moshtaraOwner: null,
        });
      }
    }
    return game;
  };

  const markPendingNewGameFromEvents = () => {
    if (events.includes("GameStarted") || isNewGameBundle(events)) {
      newGameFlag.value = true;
    }
  };

  const handelDetail = () => {
    // Mid end-flow: park new match in queue; keep showing current `game`.
    markPendingNewGameFromEvents();
    if (events.includes("ScoreDecreased") && newGame.value?.winner == null) {
      if (!game.value || !newGame.value) return;
      if (newGameFlag.value || isNewGameBundle(events)) return;
      gameService.send({ type: "UPDATE_CONTEXT", ended: null });
      game.value.sakkas = newGame.value.sakkas;
    }
    if (events.includes("ScoreIncreased") && newGame.value?.winner == null) {
      if (!game.value || !newGame.value) return;
      if (newGameFlag.value || isNewGameBundle(events)) return;
      game.value.sakkas = newGame.value.sakkas;
    }
  };
  const handelWinner = () => {
    markPendingNewGameFromEvents();
  };
  const handelStatics = () => {
    markPendingNewGameFromEvents();
  };

  const handelScore = (opts: { allowFlowTransitions?: boolean } = {}) => {
    const allowFlow = opts.allowFlowTransitions !== false;

    if (events.includes("NamesChanged") && events.length == 1) {
      if (isFlowBusy() || newGameFlag.value) return;
      if (!game.value || !newGame.value) return;
      game.value.themName = newGame.value.themName;
      game.value.usName = newGame.value.usName;
      game.value.themPlayers = newGame.value.themPlayers;
      game.value.usPlayers = newGame.value.usPlayers;
    }
    if (isNewGameBundle(events) || events.includes("GameStarted")) {
      enqueueOrApplyNewGame();
    } else if (
      events.includes("IsCurrentSakkaMashdodaChanged") &&
      !isFlowBusy()
    ) {
      game.value = newGame.value;
    }

    if (events.includes("ScoreIncreased")) {
      // Keep normal stream flow: only leave score → detail from score.main
      if (allowFlow) {
        gameService.send({ type: "TO_OUTRO" });
      }
      const gameedndedevents: BalootGameEvent[] = ["SakkaEnded", "GameEnded"];
      if (gameedndedevents.every((event) => events.includes(event))) {
        game.value = newGame.value;
      } else {
        if (!game.value || !newGame.value) return;
        game.value.sakkas = newGame.value.sakkas;
      }
    }
    if (events.includes("ScoreUpdated") && newGame.value?.winner !== null) {
      if (allowFlow) {
        gameService.send({ type: "TO_OUTRO" });
      }
      game.value = newGame.value;
    }

    if (events.includes("ScoreUpdated") || events.includes("ScoreDecreased")) {
      if (!game.value || !newGame.value) return;
      if (newGameFlag.value && isNewGameBundle(events)) return;
      game.value.sakkas = newGame.value.sakkas;
    }
    const contimuefrombackEvents: BalootGameEvent[] = [
      "ScoreDecreased",
      "GameContinuedFromBack",
    ];
    if (contimuefrombackEvents.every((event) => events.includes(event))) {
      game.value = newGame.value;
    }
  };
  // to show  winner
  const { enabled: winnerOverlayEnabled } = useWinnerOverlayEnabled("baloot");
  const handelGameEnded = () => {
    let winner = false;

    const us_photo =
      game?.value &&
      game?.value?.usPlayers.length > 0 &&
      game?.value?.usPlayers[0].url &&
      game?.value?.usPlayers[1].url;
    const them_photo =
      game?.value &&
      game?.value?.themPlayers.length > 0 &&
      game?.value?.themPlayers[0].url &&
      game?.value?.themPlayers[1].url;

    if (game?.value?.winner) {
      if (game?.value?.winner == "Us" && us_photo) {
        winner = true;
      } else if (game?.value?.winner == "Them" && them_photo) {
        winner = true;
      }
    }
    gameService.send({
      type: "UPDATE_CONTEXT",
      ended: winner && winnerOverlayEnabled.value,
    });
  };
  // to show statics
  const handelSakkaEnded = () => {
    sakka_ended.value = true;
    if (statics.value) {
      const advanced_write = game.value?.sakkas[
        game.value?.sakkas.length - 1
      ].moshtaras.every((m) => {
        return m.advancedDetails != null;
      });

      if (advanced_write) {
        gameService.send({ type: "UPDATE_ENDSAKKA", sakkaended: true });
      }
    }
  };

  const setGameData = (gameData: any) => {
    if (!game.value) {
      game.value = gameData as GameDataI;
    } else {
      game.value = gameData as GameDataI;
    }
  };

  // players images - using computed properties
  const top = computed(() => {
    const usPlayer0 = game.value?.usPlayers?.[0];
    if (usPlayer0 && usPlayer0.url) {
      return {
        id: usPlayer0.id,
        name: usPlayer0.name,
        url: usPlayer0.url,
        index: usPlayer0.index,
      };
    }
    return undefined;
  });

  const bottom = computed(() => {
    const usPlayer1 = game.value?.usPlayers?.[1];
    if (usPlayer1 && usPlayer1.url) {
      return {
        id: usPlayer1.id,
        name: usPlayer1.name,
        url: usPlayer1.url,
        index: usPlayer1.index,
      };
    }
    return undefined;
  });

  const left = computed(() => {
    const themPlayer1 = game.value?.themPlayers?.[1];
    if (themPlayer1 && themPlayer1.url) {
      return {
        id: themPlayer1.id,
        name: themPlayer1.name,
        url: themPlayer1.url,
        index: themPlayer1.index,
      };
    }
    return undefined;
  });

  const right = computed(() => {
    const themPlayer0 = game.value?.themPlayers?.[0];
    if (themPlayer0 && themPlayer0.url) {
      return {
        id: themPlayer0.id,
        name: themPlayer0.name,
        url: themPlayer0.url,
        index: themPlayer0.index,
      };
    }
    return undefined;
  });

  const themName = computed(() => {
    return game.value?.themName
      ? game.value?.themName
      : game.value?.themPlayers.length == 0
        ? "لهم"
        : game.value?.themPlayers[0].name +
          " | " +
          game.value?.themPlayers[1].name;
  });

  const usName = computed(() => {
    return game.value?.usName
      ? game.value?.usName
      : game.value?.usPlayers.length == 0
        ? "لنا"
        : game.value?.usPlayers[0].name + " | " + game.value?.usPlayers[1].name;
  });
  const BoardStyles = ref({
    dimension: {
      height: "1920px",
      width: "1080px",
    },
    scorePanel: {
      "margin-top": "0px",
      left: "0px",
      top: "0px",
      height: "295px",
      scale: 0.9,
      leftTeam: {
        name: {
          transform: `translate(0px,0px)`,
          "font-size": "30px",
        },
        score: {
          transform: `translate(0px,0px)`,
          "font-size": "50px",
        },
      },
      rightTeam: {
        name: {
          transform: `translate(0px,0px)`,
          "font-size": "30px",
        },
        score: {
          transform: `translate(0px,0px)`,
          "font-size": "50px",
        },
      },
    },
    leftPlayer: {
      top: "calc(50% - 100px)",
      left: "0px",
      height: "200px",
      width: "200px",
    },
    rightPlayer: {
      top: "calc(50% - 100px)",
      right: "0px",
      height: "200px",
      width: "200px",
    },
    bottomPlayer: {
      left: "calc(50% - 100px)",
      bottom: "0px",
      height: "200px",
      width: "200px",
    },
    detailScore: {
      color: "#000000",
      "font-size": "70px",
    },
    playerImageWidth: "200px",
  });
  watch(
    boardSettings,
    (newVal) => {
      // console.log(" ____ boardSettings ____", newVal);
      const portraitBoardSettings = boardSettings.value?.portrait;
      if (!portraitBoardSettings) {
        // console.log(" ____ portraitBoardSettings ____", portraitBoardSettings);
        return;
      }

      // Use Object.assign to maintain reactivity
      Object.assign(BoardStyles.value, {
        dimension: {
          height: portraitBoardSettings.dimension.height + "px",
          width: portraitBoardSettings.dimension.width + "px",
        },

        scorePanel: {
          "margin-top": portraitBoardSettings.scorePanel.topMargin + "px",
          left: portraitBoardSettings.scorePanel.position.left + "px",
          top: portraitBoardSettings.scorePanel.position.top + "px",
          height: portraitBoardSettings.scorePanel.height + "px",
          scale: portraitBoardSettings.scorePanel.position.scale,
          leftTeam: {
            name: {
              transform: `translate(${portraitBoardSettings.scorePanel.leftTeam.name.left}px, ${portraitBoardSettings.scorePanel.leftTeam.name.top}px)`,
              "font-size":
                portraitBoardSettings.scorePanel.leftTeam.name.size + "px",
            },
            score: {
              transform: `translate(${portraitBoardSettings.scorePanel.leftTeam.score.left}px,${portraitBoardSettings.scorePanel.leftTeam.score.top}px)`,
              "font-size":
                portraitBoardSettings.scorePanel.leftTeam.score.size + "px",
            },
          },
          rightTeam: {
            name: {
              transform: `translate(${portraitBoardSettings.scorePanel.rightTeam.name.left}px, ${portraitBoardSettings.scorePanel.rightTeam.name.top}px)`,
              "font-size":
                portraitBoardSettings.scorePanel.rightTeam.name.size + "px",
            },
            score: {
              transform: `translate(${portraitBoardSettings.scorePanel.rightTeam.score.left}px,${portraitBoardSettings.scorePanel.rightTeam.score.top}px)`,
              "font-size":
                portraitBoardSettings.scorePanel.rightTeam.score.size + "px",
            },
          },
        },
        leftPlayer: {
          top: `calc(50% - ${(portraitBoardSettings.playerImageWidth ?? 200) / 2}px  + ${portraitBoardSettings.leftPlayer.top}px )`,
          left: `${portraitBoardSettings.leftPlayer.left}px`,
          height: `${portraitBoardSettings.playerImageWidth}px`,
          width: `${portraitBoardSettings.playerImageWidth}px`,
        },
        rightPlayer: {
          top: `calc(50% - ${(portraitBoardSettings.playerImageWidth ?? 200) / 2}px + ${portraitBoardSettings.rightPlayer.top}px )`,
          right: `${portraitBoardSettings.rightPlayer.right}px`,
          height: `${portraitBoardSettings.playerImageWidth}px`,
          width: `${portraitBoardSettings.playerImageWidth}px`,
        },
        bottomPlayer: {
          left: `calc(50% - ${(portraitBoardSettings.playerImageWidth ?? 200) / 2}px + ${portraitBoardSettings.bottomPlayer.left}px )`,
          bottom: `${portraitBoardSettings.bottomPlayer.bottom}px`,
          height: `${portraitBoardSettings.playerImageWidth}px`,
          width: `${portraitBoardSettings.playerImageWidth}px`,
        },
        detailScore: {
          color: portraitBoardSettings.detailScore.color,
          "font-size": portraitBoardSettings.detailScore.fontSize + "px",
        },
        playerImageWidth: `${portraitBoardSettings.playerImageWidth ?? 200}px`,
      });

      console.log("data of BoardStyles", BoardStyles.value);
    },
    { deep: true, immediate: true },
  );

  const last_sakka = computed<SakkaI | undefined>(() => {
    return game.value?.sakkas[game.value?.sakkas.length! - 1];
  });

  const ended_moshtras = computed(() => {
    return last_sakka.value?.moshtaras.filter((m) => {
      return m.state == "Ended";
    });
  });

  const gameState = computed(() => {
    return game.value?.state;
  });

  const usGameScore = computed(() => {
    return game.value?.usGameScore;
  });

  const themGameScore = computed(() => {
    return game.value?.themGameScore;
  });

  const statusUs = computed(() => {
    if (statics.value) return statics.value.usStatistics;
  });
  const statusThem = computed(() => {
    if (statics.value) return statics.value.themStatistics;
  });

  const winner = computed(() => {
    if (game?.value?.winner) {
      if (game.value.winner == "Us") {
        return {
          players:
            game.value.usPlayers.length > 0 ? game.value.usPlayers : null,
          name: game.value.usName,
          type: "Us",
        };
      } else {
        return {
          players:
            game.value.themPlayers.length > 0 ? game.value.themPlayers : null,
          name: game.value.themName,
          type: "Them",
        };
      }
    }
  });

  return {
    game: game,
    boardSettings: boardSettings,
    statics,
    snapshot,
    gameService,

    //data to repersent
    top,
    bottom,
    left,
    right,
    themName,
    usName,
    BoardStyles,
    last_sakka,
    ended_moshtras,
    gameState,
    usGameScore,
    themGameScore,
    statusUs,
    statusThem,
    winner,
    // connection
    initializeConnection,
    syncBoardForCurrentRoute,
    syncLastError,
    hubConnectionState: gameConnection.connectionState,
    hubConnectionError: gameConnection.connectionError,

    // set data for index page
    setGameData,
  };
});
