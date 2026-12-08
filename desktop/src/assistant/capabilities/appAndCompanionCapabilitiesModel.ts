/**
 * Pure capability descriptors for Todos, Full-Software App Control (incl. Preferences,
 * Update Check, Item Detail & View Filter), Arbitrations, Alerts/Snipers,
 * Tier-2 Confirmation Proposals, Long-Term Memory, and On-Demand Puppet Choreography.
 * Zero React/Tauri/DOM/localStorage dependencies (ARCH001 pure model).
 */
import { z } from 'zod';
import {
  ORDIS_DIRECTOR_ACTIONS,
  ORDIS_DIRECTOR_MOODS,
  ORDIS_DIRECTOR_PROP_NAMES,
  ORDIS_DIRECTOR_SOUNDS,
  buildDirectorCueFromToolArgs,
} from '../../ordisDirectorModel.ts';
import {
  APP_ACTION_PROPOSAL_KINDS,
  buildAppActionProposalPlan,
  executeAlertsAndSnipersToolAction,
  executeArbitrationToolAction,
  executeGoalsToolAction,
  executeInspectGameScreenWithImage,
  executeMemoryToolAction,
  executeSearchPastSessionsToolAction,
} from '../appCapabilitiesModel.ts';
import type { OrdisCapabilityDescriptor } from '../capabilityRegistryModel.ts';
import { containsSensitiveSecret } from '../memoryModel.ts';
import {
  createCanonicalExecutor,
  extractFirstQuery,
} from './coreCapabilitiesModel.ts';

export const manageTodosSchema = z.object({
  action: z
    .enum(['list', 'add', 'update', 'increment', 'complete', 'remove', 'reorder'])
    .describe('Tactical TodoList operation.'),
  todoId: z.string().optional().describe('Required for update/increment/complete/remove/reorder.'),
  title: z.string().optional().describe('Required for add: concise task title (e.g. "今日三傻 10 连").'),
  notes: z.string().optional().describe('Optional task notes.'),
  category: z
    .enum(['eidolon', 'bounty', 'arbitration', 'farming', 'mastery', 'relic', 'daily', 'custom'])
    .optional()
    .describe('Task category badge.'),
  priority: z.number().int().min(0).max(200).optional().describe('Sort priority (lower appears first).'),
  target: z.number().int().min(1).max(9999).optional().describe('Goal target count (default 1).'),
  current: z.number().int().min(0).max(9999).optional().describe('Current completed count.'),
  delta: z.number().int().optional().describe('For action="increment": count delta (default +1).'),
  completed: z.boolean().optional().describe('For action="complete": set completion state.'),
  resetPolicy: z.enum(['none', 'daily', 'weekly']).optional().describe('Auto-reset cadence.'),
  notifyEnabled: z.boolean().optional().describe('Send Windows toast + Ordis alert when trigger window opens.'),
  linkedItemId: z.string().optional().describe('Optional linked Lotus itemId.'),
  trigger: z
    .object({
      kind: z
        .enum(['always', 'cycle', 'bounty_reward', 'arbitration', 'fissure', 'reward_mission'])
        .describe('Live world trigger type.'),
      cycleId: z.enum(['cetus', 'earth', 'vallis', 'cambion', 'zariman', 'duviri']).optional().describe('For kind="cycle": open-world hub.'),
      targetState: z.string().optional().describe('For kind="cycle": e.g. "night", "warm", "fass".'),
      query: z.string().optional().describe('Reward/mission keyword for bounty_reward or reward_mission.'),
      itemId: z.string().optional().describe('Specific reward itemId for bounty_reward.'),
      syndicateTag: z.string().optional().describe('Syndicate tag for bounty_reward.'),
      tiers: z.array(z.string()).optional().describe('Arbitration rating tiers (e.g. ["S", "A"]).'),
      nodeQuery: z.string().optional().describe('Node keyword for arbitration/fissure.'),
      tier: z.string().optional().describe('Fissure era (Lith/Meso/Neo/Axi/Omnia).'),
      steelPath: z.boolean().optional().describe('Filter Steel Path fissures.'),
      missionType: z.string().optional().describe('Mission type (e.g. Capture, Cascade, Survival).'),
      rewardCategory: z.enum(['catalyst', 'reactor', 'exilus', 'weapon', 'any']).optional().describe('For kind="reward_mission".'),
    })
    .optional()
    .describe('Optional live Origin System window trigger (e.g. Cetus Night for Eidolons).'),
  targetIndex: z.number().int().min(0).max(200).optional().describe('For action="reorder": destination index.'),
  lang: z.enum(['zh', 'en']).optional().describe('Preferred display language.'),
});

const appPreferencePatchSchema = z.object({
  theme: z
    .string()
    .optional()
    .describe('Theme preset id or name (e.g. "aleca", "midnight", "jade", "default").'),
  accent: z.enum(['violet', 'mint', 'blue']).optional().describe('UI accent color.'),
  language: z
    .enum(['zh', 'zh-CN', 'en', 'follow-warframe'])
    .optional()
    .describe('Interface language ("zh", "en", or "follow-warframe").'),
  reducedMotion: z
    .boolean()
    .optional()
    .describe('Enable/disable Reduced Motion tier (true = reduced, false = full).'),
  uiZoom: z.number().min(70).max(150).optional().describe('UI zoom percentage (70..150, step 10).'),
  perfMonitor: z.boolean().optional().describe('Enable/disable the performance monitor HUD.'),
  ordisVoice: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Partial Ordis TTS/voice playback preferences (e.g. ttsEnabled, ttsAutoReadReplies, ttsRate, ttsPitch, ttsVolume, ttsCephalonFilter, duckGameAudio, muteOnVoiceChat, fastReflexEnabled, bargeInEnabled, ttsVoiceName).'),
  ordisReactions: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Partial Ordis live reaction preferences (e.g. enabled, useAiQuipPack, platGainMin).'),
  ordisIdleChatter: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Partial Ordis idle chatter preferences (e.g. enabled, frequency, autonomousMotion, takeoverNotifications).'),
  ordisChoreography: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Partial Ordis choreography/persona preferences (e.g. persona: "ordis"|"concise", autonomousMotion: boolean).'),
  appPrefs: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Partial desktop UI preferences (warnOnClose, closeAction, launchOnSecondary, statsTabEnabled, rememberMarketStatus, fullInventoryExperienceEnabled, takeRankIntoAccount).'),
});

export const appControlSchema = z.object({
  kind: z
    .enum([
      'favorite',
      'navigate',
      'set_market_status',
      'sync_inventory',
      'window_control',
      'routine_check',
      'system_status',
      'switch_account',
      'update_app_preference',
      'check_app_update',
      'open_item_detail',
      'highlight_ui',
    ])
    .describe(
      'favorite: list/add/remove tracked favorite items; navigate: switch TennoLedger page/sub-view (including settings tabs, optional spotlightTarget/spotlightLabel) or open WM trade modal; set_market_status: update WM online status; sync_inventory: trigger live Warframe inventory sync; window_control: open/hide/toggle/focus/status for todo_hud, arbitration_live, ordis_float, main_window, or overlay_preview; routine_check: mark/unmark a manual Routine Advisor task; system_status: read collector/OCR/diagnostics/preferences/account profiles/themes/updater status; switch_account: switch active Warframe account scope; update_app_preference: update theme, accent, language (zh/en), reducedMotion, uiZoom, perfMonitor, Ordis voice/reactions/idle-chatter/choreography prefs, or safe desktop UI appPrefs immediately; check_app_update: read-only non-destructive check of TennoLedger update status; open_item_detail: navigate & open item detail modal by itemId/query; highlight_ui: spotlight a UI control on screen with an explanatory callout.',
    ),
  action: z.enum(['list', 'add', 'remove']).optional().describe('Required for kind="favorite".'),
  itemIds: z.array(z.string().min(1)).optional().describe('Exact Lotus itemIds for favorite add/remove.'),
  queries: z.array(z.string().min(1)).optional().describe('Item names for favorite add/remove.'),
  page: z
    .enum([
      'foundry',
      'mastery',
      'inventory',
      'relic',
      'resources',
      'planner',
      'rivens',
      'market',
      'analytics',
      'routine',
      'arbitrations',
      'bounties',
      'overview',
      'world',
      'settings',
      'help',
    ])
    .optional()
    .describe('Target page for navigate or open_item_detail.'),
  view: z
    .string()
    .optional()
    .describe(
      'Optional sub-view (e.g. orders/contracts, mining/shards, mods/endo/loadout/farm-routes, general/overlays/notifications/ordis/themes/premium).',
    ),
  openMarketItemId: z.string().optional().describe('Open WM trade modal directly for this Lotus itemId.'),
  openMarketQuery: z.string().optional().describe('Open WM trade modal directly by searching this item name.'),
  status: z
    .enum(['ingame', 'online', 'invisible', 'auto'])
    .optional()
    .describe('Required for kind="set_market_status": target Warframe.market presence status.'),
  target: z
    .enum(['todo_hud', 'arbitration_live', 'ordis_float', 'main_window', 'overlay_preview'])
    .optional()
    .describe('For kind="window_control": target floating window or overlay.'),
  windowAction: z
    .enum(['open', 'hide', 'toggle', 'focus', 'status'])
    .optional()
    .describe('For kind="window_control": action to perform on the target overlay or panel.'),
  overlayKind: z
    .enum([
      'relic-rewards',
      'relic-recommendations',
      'trade-finished',
      'riven-chat',
      'riven-reroll',
      'game-notification',
    ])
    .optional()
    .describe('For kind="window_control" with target="overlay_preview": overlay kind to preview.'),
  routineTaskId: z.string().optional().describe('For kind="routine_check": Routine Advisor task ID.'),
  routineResetKey: z
    .string()
    .optional()
    .describe('For kind="routine_check": current resetKey from query_account(section="routine").'),
  routineDone: z.boolean().optional().describe('For kind="routine_check": true=completed, false=undo.'),
  targetScope: z.string().optional().describe('For kind="switch_account": account scope ID from system_status.'),
  preferencePatch: appPreferencePatchSchema
    .optional()
    .describe('For kind="update_app_preference": grouped preference fields to update.'),
  theme: appPreferencePatchSchema.shape.theme,
  accent: appPreferencePatchSchema.shape.accent,
  language: appPreferencePatchSchema.shape.language,
  reducedMotion: appPreferencePatchSchema.shape.reducedMotion,
  uiZoom: appPreferencePatchSchema.shape.uiZoom,
  perfMonitor: appPreferencePatchSchema.shape.perfMonitor,
  ordisVoice: appPreferencePatchSchema.shape.ordisVoice,
  ordisReactions: appPreferencePatchSchema.shape.ordisReactions,
  ordisIdleChatter: appPreferencePatchSchema.shape.ordisIdleChatter,
  ordisChoreography: appPreferencePatchSchema.shape.ordisChoreography,
  appPrefs: appPreferencePatchSchema.shape.appPrefs,
  includeNetworkCheck: z
    .boolean()
    .optional()
    .describe('For kind="check_app_update": also probe update mirror network reachability.'),
  itemId: z.string().optional().describe('For kind="open_item_detail": exact Lotus itemId.'),
  query: z
    .string()
    .optional()
    .describe('For kind="open_item_detail": item name or search keyword.'),
  spotlightTarget: z
    .string()
    .optional()
    .describe('CSS data-ordis-target key, page id, or element label to spotlight on screen.'),
  spotlightLabel: z
    .string()
    .optional()
    .describe('Short guidance callout shown next to the spotlight ring.'),
  lang: z.enum(['zh', 'en']).optional().describe('Preferred display language.'),
});

export const manageArbitrationsSchema = z.object({
  action: z
    .enum([
      'status',
      'history',
      'run_detail',
      'node_notes',
      'save_node_note',
      'open_live',
      'hide_live',
      'propose_delete_run',
    ])
    .describe(
      'Arbitration capture & strategy notes: status (live capture telemetry), history (past runs), run_detail (full run report by runId), node_notes (read per-node notes), save_node_note (save strategy note for node), open_live/hide_live (toggle floating live monitor), propose_delete_run (render Tier-2 confirmation card to delete a saved run).',
    ),
  runId: z.string().optional().describe('Saved Arbitration run ID for run_detail or propose_delete_run.'),
  node: z.string().optional().describe('Star-chart node name for save_node_note.'),
  note: z.string().optional().describe('Strategy note content for save_node_note (empty string clears).'),
  query: z.string().optional().describe('Optional keyword filter for history or node_notes.'),
  limit: z.number().int().min(1).max(50).optional().describe('Max history rows to return.'),
});

export const manageAlertsAndSnipersSchema = z.object({
  domain: z
    .enum(['world_subscriptions', 'bounty_subscriptions', 'riven_sniper', 'overlay_prefs'])
    .describe('Alert/overlay configuration domain to inspect or propose updates for.'),
  action: z
    .enum(['list', 'propose_update', 'test_notification'])
    .describe(
      'list: read current rules/preferences; propose_update: render human-reviewed confirmation card to update rules; test_notification: fire a test notification.',
    ),
  patch: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('For action="propose_update": structured patch object describing the rule or preference changes.'),
  reason: z.string().optional().describe('Short reason shown on the confirmation card.'),
});

export const proposeAppActionsSchema = z.object({
  title: z.string().optional().describe('Short confirmation card title.'),
  operations: z
    .array(
      z.object({
        kind: z
          .enum(APP_ACTION_PROPOSAL_KINDS)
          .describe(
            'High-risk / external / destructive / system-file app operation kind: riven_auction_create/update/close, confirm_trade, delete_arbitration_run, delete_loadout, update_alert_subscriptions, update_riven_snipers, update_overlay_prefs, send_trade_reputation, collector_toggle, export_data, ledger_delete_entry, trade_inbox_dismiss.',
          ),
        targetId: z
          .string()
          .optional()
          .describe('Target ID (auctionId, runId, loadoutId, entryId, candidateId, export kind, partner name, etc.).'),
        label: z.string().optional().describe('Human-readable label for this operation.'),
        summary: z.string().optional().describe('Concise change summary shown to the Operator.'),
        payload: z.record(z.string(), z.unknown()).optional().describe('Operation payload fields.'),
      }),
    )
    .min(1)
    .max(10)
    .describe('1 to 10 high-risk/external operations queued for Operator confirmation.'),
});

export const manageMemorySchema = z.object({
  action: z
    .enum(['list', 'remember', 'forget', 'update_core'])
    .describe(
      'list=recall stored long-term memories, remember=save/update a persistent preference, goal, playstyle, or fact, update_core=evolve Ordis Core Persona or Operator Relationship Bond block, forget=delete by id or query.',
    ),
  coreSlot: z
    .enum(['persona', 'operator_bond'])
    .optional()
    .describe(
      'Core memory slot when action="update_core" (or remember with coreSlot): "persona" for Ordis evolving voice/rapport style, "operator_bond" for relationship trust & life context with the Operator.',
    ),
  id: z.string().optional().describe('Existing memory id (optional for remember, or target for forget).'),
  category: z
    .enum(['preference', 'goal', 'playstyle', 'fact', 'milestone'])
    .optional()
    .describe('Memory category.'),
  content: z
    .string()
    .optional()
    .describe('Concise, concrete fact or core block text (required when action="remember" or "update_core").'),
  importance: z.number().int().min(1).max(5).optional().describe('Importance priority 1..5 (default 3).'),
  pinned: z.boolean().optional().describe('Pin so this memory is always recalled regardless of query.'),
  query: z.string().optional().describe('Optional keyword filter for list or forget.'),
  limit: z.number().int().min(1).max(50).optional().describe('Max memories to return (default 20).'),
});

export const manageGoalsSchema = z.object({
  action: z
    .enum(['list', 'create', 'complete', 'pause', 'delete'])
    .describe(
      'list=inspect active/paused/completed persistent goals, create=register a new tracked price watch, farm/craft/mastery target, or custom goal, complete=mark goal completed, pause=pause tracking, delete=remove goal.',
    ),
  id: z.string().optional().describe('Target goal ID (required for complete/pause/delete, optional for create).'),
  title: z.string().optional().describe('Concise goal title (required when action="create").'),
  goalType: z
    .enum(['price_watch', 'farm_target', 'mastery_target', 'craft_target', 'custom'])
    .optional()
    .describe('Goal evaluation type for proactive background tracking.'),
  target: z
    .object({
      itemSlug: z.string().optional().describe('Warframe.market slug for price_watch (e.g. "wisp_prime_set").'),
      itemName: z.string().optional().describe('Item display name for price_watch or farm_target.'),
      maxPlat: z.number().positive().optional().describe('Buy-watch trigger ceiling in Platinum.'),
      minPlat: z.number().positive().optional().describe('Sell-watch trigger floor in Platinum.'),
      itemIds: z.array(z.string().min(1)).optional().describe('Lotus itemIds to track for farm_target/craft_target.'),
      requiredCount: z.number().int().min(1).max(9999).optional().describe('Required count or part count.'),
      targetMr: z.number().int().min(1).max(40).optional().describe('Target Mastery Rank for mastery_target.'),
      notes: z.string().optional().describe('Optional concise notes.'),
    })
    .optional()
    .describe('Structured target criteria evaluated against live market prices and inventory.'),
  status: z.enum(['active', 'paused', 'completed']).optional().describe('Optional status filter for list or initial status for create.'),
  progressSummary: z.string().optional().describe('Optional manual progress summary.'),
  limit: z.number().int().min(1).max(60).optional().describe('Max goals to return (default 30).'),
});

export const searchPastSessionsSchema = z.object({
  query: z
    .string()
    .min(1)
    .describe('Semantic or keyword query to find relevant past Ordis conversations and snippets.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe('Maximum matching sessions to return (default 6).'),
});

export const inspectGameScreenSchema = z.object({
  reason: z
    .string()
    .max(160)
    .optional()
    .describe('Short reason explaining what on screen needs inspection.'),
  focus: z
    .enum(['build', 'riven', 'relic', 'trade', 'general'])
    .optional()
    .describe('Target visual focus area: build, riven, relic, trade, or general.'),
});

export const ordisPerformStepSchema = z.object({
  mood: z
    .enum(ORDIS_DIRECTOR_MOODS)
    .optional()
    .describe('Ordis expression/posture: idle, curious, ready, thinking, glitch, happy, smug (cheeky taunt), comfort (warm empathy).'),
  action: z
    .enum(ORDIS_DIRECTOR_ACTIONS)
    .optional()
    .describe('One-shot Rive performance: startle_wake, spin_joy, idle_glitch, prop_juggle, prop_dunk (Grineer hoop), screen_bonk, scan_beam, alert_pulse, void_portal_blink (Nova Worm Hole), look_around, patrol_hop.'),
  prop: z
    .enum(ORDIS_DIRECTOR_PROP_NAMES)
    .optional()
    .describe('Warframe currency texture for prop_juggle / prop_dunk: platinum, ducats, endo, or kuva.'),
  turnX: z
    .number()
    .min(-1)
    .max(1)
    .optional()
    .describe('Direct 2.5D head/body horizontal turn (-1 full left to +1 full right) for custom non-preset choreography.'),
  lookY: z
    .number()
    .min(-1)
    .max(1)
    .optional()
    .describe('Direct vertical gaze/lid pitch (-1 look up to +1 look down) for custom choreography.'),
  diveTilt: z
    .number()
    .min(-1)
    .max(1)
    .optional()
    .describe('Direct flight banking/wing-sweep tilt (-1 left bank to +1 right bank) for custom choreography.'),
  facing: z.enum(['left', 'right']).optional().describe('Explicit facing direction for this beat.'),
  blink: z.boolean().optional().describe('Trigger a crisp eye blink at the start of this beat.'),
  sound: z
    .enum(ORDIS_DIRECTOR_SOUNDS)
    .optional()
    .describe('Optional paired procedural Web Audio SFX cue.'),
  durationMs: z
    .number()
    .int()
    .min(180)
    .max(4500)
    .optional()
    .describe('Duration of this choreography beat in milliseconds (180..4500).'),
});

export const ordisPerformSchema = ordisPerformStepSchema.extend({
  sequence: z
    .array(ordisPerformStepSchema)
    .min(1)
    .max(6)
    .optional()
    .describe('Optional multi-beat custom choreography (1 to 6 sequential beats combining turnX, lookY, diveTilt, blink, moods, and actions beyond single presets).'),
  caption: z
    .string()
    .max(120)
    .optional()
    .describe('Optional brief floating companion caption to accompany the performance.'),
});

export const APP_AND_COMPANION_CAPABILITY_DESCRIPTORS: readonly OrdisCapabilityDescriptor<any, any>[] = [
  {
    id: 'todos.manage_todos',
    toolName: 'manage_todos',
    domain: 'todos',
    safetyTier: 'safe_write',
    mutating: true,
    isMutatingCall: args => {
      const act = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'list';
      return act !== 'list';
    },
    description:
      'Manage the player tactical TodoList (list/add/update/increment/complete/remove/reorder) with optional live world triggers (Cetus Night, bounties, arbitrations, fissures, reward missions).',
    promptSummaryEn:
      'List, add, update, increment, complete, remove, or reorder tactical Todos with live world triggers.',
    promptSummaryZh: '管理战术待办清单（查看/创建/更新/推进/完成/删除/排序，支持实时世界触发器）。',
    inputSchema: manageTodosSchema,
    formatCallSummary: (rec, en) => {
      const act = String(rec.action ?? 'list');
      const rawTitle = typeof rec.title === 'string' ? rec.title.trim() : '';
      if (act === 'add') {
        return rawTitle
          ? en
            ? `Adding tactical Todo: ${rawTitle}`
            : `创建战术待办：${rawTitle}`
          : en
            ? 'Adding tactical Todo'
            : '创建战术待办';
      }
      if (act === 'list') return en ? 'Reading tactical TodoList' : '读取战术待办清单';
      return en ? `Updating tactical Todo (${act})` : `更新战术待办（${act}）`;
    },
    execute: createCanonicalExecutor('manage_todos', manageTodosSchema),
  },
  {
    id: 'app.app_control',
    toolName: 'app_control',
    domain: 'app',
    safetyTier: 'safe_write',
    mutating: true,
    isMutatingCall: args => {
      const kind = typeof args.kind === 'string' ? args.kind.trim().toLowerCase() : '';
      if (kind === 'system_status' || kind === 'check_app_update') return false;
      if (kind === 'favorite') {
        const act = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'list';
        return act !== 'list';
      }
      if (kind === 'window_control') {
        const wa = typeof args.windowAction === 'string' ? args.windowAction.trim().toLowerCase() : '';
        return wa !== 'status';
      }
      return true;
    },
    description:
      'Safe local TennoLedger app control: favorite, navigate (switch page/sub-view incl. settings tabs or open WM trade modal), set_market_status, sync_inventory (trigger live game sync), window_control (todo_hud/arbitration_live/ordis_float/main_window/overlay_preview), routine_check (mark/undo Routine task), system_status (collector/diagnostics/profiles/prefs), switch_account, update_app_preference (theme/language/reducedMotion/perfMonitor/Ordis voice & reaction prefs), check_app_update (non-destructive update status check), or open_item_detail.',
    promptSummaryEn:
      'Control TennoLedger directly: favorites, navigate, WM presence, inventory sync, HUD/windows, routine checks, system status, account switch, app/Ordis preferences, update status check, and item detail modal.',
    promptSummaryZh:
      '直接操控软件：收藏、页面跳转、WM 状态、库存同步、浮窗控制、例行打卡、系统诊断、切号、主题/语言/动效/性能监控/Ordis 偏好、检查更新状态与打开物品详情。',
    inputSchema: appControlSchema,
    formatCallSummary: (rec, en) => {
      const firstQuery = extractFirstQuery(rec);
      if (rec.kind === 'favorite') {
        return firstQuery
          ? en
            ? `Updating favorites: ${firstQuery}`
            : `管理收藏：${firstQuery}`
          : en
            ? 'Managing favorites'
            : '管理追踪收藏';
      }
      if (rec.kind === 'set_market_status') {
        const st = typeof rec.status === 'string' ? rec.status : '';
        return st
          ? en
            ? `Setting WM status: ${st}`
            : `切换 WM 在线状态：${st}`
          : en
            ? 'Updating WM online status'
            : '切换 WM 在线状态';
      }
      if (rec.kind === 'sync_inventory') {
        return en ? 'Triggering live Warframe inventory sync' : '触发游戏库存实时同步';
      }
      if (rec.kind === 'window_control') {
        const tgt = typeof rec.target === 'string' ? rec.target : 'window';
        return en ? `Controlling window: ${tgt}` : `控制浮窗/窗口：${tgt}`;
      }
      if (rec.kind === 'routine_check') {
        return en ? 'Updating Routine Advisor checkoff' : '更新例行清单打卡状态';
      }
      if (rec.kind === 'system_status') {
        return en ? 'Checking system & collector diagnostics' : '读取同步器与系统诊断状态';
      }
      if (rec.kind === 'switch_account') {
        return en ? 'Switching Warframe account scope' : '切换当前账号档案';
      }
      if (rec.kind === 'update_app_preference') {
        return en ? 'Updating app & Ordis preferences' : '更新应用与 Ordis 偏好设置';
      }
      if (rec.kind === 'check_app_update') {
        return en ? 'Checking for TennoLedger updates' : '检查 TennoLedger 客户端更新';
      }
      if (rec.kind === 'open_item_detail') {
        const target = firstQuery || (typeof rec.itemId === 'string' ? rec.itemId.trim() : '');
        return target
          ? en
            ? `Opening item detail: ${target}`
            : `打开物品详情：${target}`
          : en
            ? 'Opening item detail modal'
            : '打开物品详情弹窗';
      }
      if (rec.kind === 'highlight_ui') {
        const spot =
          typeof rec.spotlightTarget === 'string' && rec.spotlightTarget.trim()
            ? rec.spotlightTarget.trim()
            : firstQuery;
        return spot
          ? en
            ? `Highlighting UI: ${spot}`
            : `聚光指引界面：${spot}`
          : en
            ? 'Highlighting UI control'
            : '聚光指引界面控件';
      }
      return en ? 'Navigating TennoLedger view' : '切换软件视图 / 打开交易';
    },
    execute: createCanonicalExecutor('app_control', appControlSchema),
  },
  {
    id: 'data.manage_arbitrations',
    toolName: 'manage_arbitrations',
    domain: 'data',
    safetyTier: 'safe_write',
    mutating: true,
    isMutatingCall: args => {
      const act = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'status';
      return act !== 'status' && act !== 'history' && act !== 'run_detail' && act !== 'node_notes' && act !== 'propose_delete_run';
    },
    description:
      'Read Arbitration capture status, run history, run details, and node strategy notes; save node notes; open/hide live Arbitration monitor; or propose deleting a run (with confirmation card).',
    promptSummaryEn:
      'Inspect Arbitration capture/history/details, save node notes, toggle live monitor, or propose run deletion.',
    promptSummaryZh: '读取仲裁状态/历史/单局报告、读写节点笔记、开关悬浮小窗或提议删除记录。',
    inputSchema: manageArbitrationsSchema,
    formatCallSummary: (rec, en) => {
      const act = String(rec.action ?? 'status');
      if (act === 'history') return en ? 'Querying Arbitration history' : '检索仲裁历史战绩';
      if (act === 'run_detail') return en ? 'Inspecting Arbitration run report' : '查看单局仲裁详细报告';
      if (act === 'node_notes' || act === 'save_node_note') {
        return en ? 'Managing Arbitration node notes' : '读写仲裁节点策略笔记';
      }
      if (act === 'open_live' || act === 'hide_live') {
        return en ? 'Toggling live Arbitration monitor' : '开关实时仲裁悬浮小窗';
      }
      if (act === 'propose_delete_run') {
        return en ? 'Preparing Arbitration delete confirmation' : '生成删除仲裁记录确认方案';
      }
      return en ? 'Checking live Arbitration telemetry' : '读取实时仲裁监控状态';
    },
    execute: async (ctx, rawArgs) => {
      const fullResult = await executeArbitrationToolAction(
        rawArgs as Record<string, unknown>,
        ctx.hooks?.capabilities,
        ctx.en,
        ctx.accountScope,
      );
      return { fullResult };
    },
  },
  {
    id: 'alerts.manage_alerts_and_snipers',
    toolName: 'manage_alerts_and_snipers',
    domain: 'alerts',
    safetyTier: 'safe_write',
    mutating: true,
    isMutatingCall: args => {
      const act = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'list';
      return act !== 'list' && act !== 'propose_update';
    },
    description:
      'Inspect world/bounty alert subscriptions, Riven sniper rules, or in-game overlay preferences, fire test notifications, or propose rule updates via confirmation card.',
    promptSummaryEn:
      'Read alert subscriptions, Riven snipers, or overlay prefs; send test notifications; or propose confirmed updates.',
    promptSummaryZh: '读取提醒订阅/紫卡蹲点/浮窗偏好、发测试通知或生成修改确认卡。',
    inputSchema: manageAlertsAndSnipersSchema,
    formatCallSummary: (rec, en) => {
      const dom = String(rec.domain ?? 'world_subscriptions');
      const act = String(rec.action ?? 'list');
      if (act === 'propose_update') {
        return en ? `Drafting ${dom} update proposal` : `生成 ${dom} 订阅/蹲点修改确认方案`;
      }
      if (act === 'test_notification') {
        return en ? 'Triggering test alert notification' : '发送测试通知提醒';
      }
      return en ? `Reading ${dom} rules` : `读取 ${dom} 提醒规则`;
    },
    execute: async (ctx, rawArgs) => {
      const fullResult = await executeAlertsAndSnipersToolAction(
        rawArgs as Record<string, unknown>,
        ctx.hooks?.capabilities,
        ctx.en,
        ctx.accountScope,
      );
      return { fullResult };
    },
  },
  {
    id: 'settings.propose_app_actions',
    toolName: 'propose_app_actions',
    domain: 'settings',
    safetyTier: 'confirm_required',
    mutating: true,
    description:
      'Build a human-reviewed Tier-2 confirmation card for external, destructive, or data-maintenance actions: WFM Riven auction create/update/close, confirm_trade into Ledger, delete_arbitration_run, delete_loadout, bulk alert/sniper/overlay updates, send_trade_reputation, collector_toggle, export_data (backup/CSV), ledger_delete_entry, or trade_inbox_dismiss.',
    promptSummaryEn:
      'Queue Tier-2 confirmation cards for Riven auctions, ledger confirm/delete, trade inbox dismiss, collector toggle, data export, deletions, or bulk rule changes.',
    promptSummaryZh:
      '生成 Tier-2 确认卡：紫卡拍卖、确认/删除账目、忽略交易候选、开关采集器、备份/CSV 导出、删除记录或批量改规则。',
    inputSchema: proposeAppActionsSchema,
    formatCallSummary: (rec, en) => {
      const count = Array.isArray(rec.operations) ? rec.operations.length : 0;
      return en
        ? `Drafting confirmation plan (${count} ops)`
        : `生成待确认操作方案（${count} 项）`;
    },
    execute: async (ctx, rawArgs) => {
      const args = rawArgs as z.infer<typeof proposeAppActionsSchema>;
      const built = buildAppActionProposalPlan({
        title: args.title,
        operations: args.operations,
        accountScope: ctx.accountScope,
        en: ctx.en,
      });
      return {
        fullResult: built.ok
          ? { ok: true, tool: 'propose_app_actions', data: { plan: built.plan } }
          : { ok: false, tool: 'propose_app_actions', error: built.error },
      };
    },
  },
  {
    id: 'memory.manage_memory',
    toolName: 'manage_memory',
    domain: 'memory',
    safetyTier: 'safe_write',
    mutating: true,
    isMutatingCall: args => {
      const act = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'list';
      return act === 'remember' || act === 'forget' || act === 'update_core';
    },
    description:
      'Manage Ordis persistent cross-session long-term memories (list/remember/update_core/forget): save user preferences, build goals, playstyle habits, life context, or evolve Core Persona / Operator Relationship Bond blocks across sessions.',
    promptSummaryEn:
      'Recall, remember, evolve core persona/bond blocks, or forget persistent cross-session memories.',
    promptSummaryZh:
      '读取、写入、演进核心人格/关系羁绊区块或遗忘跨会话的长期记忆。',
    inputSchema: manageMemorySchema,
    formatCallSummary: (rec, en) => {
      const firstQuery = extractFirstQuery(rec);
      const act = String(rec.action ?? 'list');
      if (act === 'update_core' || typeof rec.coreSlot === 'string') {
        const slot = rec.coreSlot === 'persona' ? 'persona' : 'operator_bond';
        return en ? `Updating Ordis core memory (${slot})` : `更新 Ordis 核心记忆区块（${slot}）`;
      }
      if (act === 'remember') return en ? 'Saving to Ordis long-term memory' : '写入 Ordis 长期记忆';
      if (act === 'forget') return en ? 'Forgetting Ordis memory entry' : '删除 Ordis 长期记忆条目';
      return firstQuery
        ? en
          ? `Recalling Ordis memories: ${firstQuery}`
          : `检索 Ordis 长期记忆：${firstQuery}`
        : en
          ? 'Recalling Ordis long-term memories'
          : '读取 Ordis 长期记忆';
    },
    execute: async (ctx, rawArgs) => {
      const rec = rawArgs as Record<string, unknown>;
      const act = typeof rec.action === 'string' ? rec.action.trim().toLowerCase() : 'list';
      const hasCoreSlot = rec.coreSlot === 'persona' || rec.coreSlot === 'operator_bond';
      if (act === 'update_core' || (act === 'remember' && hasCoreSlot)) {
        const capHooks = ctx.hooks?.capabilities;
        if (!capHooks?.memoryAction) {
          return {
            fullResult: {
              ok: false,
              tool: 'manage_memory',
              error: ctx.en ? 'Long-term memory store unavailable' : 'Ordis 长期记忆存储当前不可用',
            },
          };
        }
        const slot: 'persona' | 'operator_bond' =
          rec.coreSlot === 'persona' ? 'persona' : 'operator_bond';
        const cleanContent = typeof rec.content === 'string' ? rec.content.trim() : '';
        if (!cleanContent) {
          return {
            fullResult: {
              ok: false,
              tool: 'manage_memory',
              error: ctx.en
                ? '`content` is required when updating core memory'
                : '更新核心记忆区块时必须提供 content 内容',
            },
          };
        }
        if (containsSensitiveSecret(cleanContent)) {
          return {
            fullResult: {
              ok: false,
              tool: 'manage_memory',
              error: ctx.en
                ? 'Refusing to store sensitive credentials in core memory'
                : '拒绝将敏感凭据写入核心记忆',
            },
          };
        }
        const topicKey = `core:${slot}` as const;
        try {
          let existingId = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : undefined;
          if (!existingId) {
            const listed = (await capHooks.memoryAction({ action: 'list', limit: 50 })) as
              | Record<string, unknown>
              | undefined;
            const listItems = Array.isArray(listed?.memories)
              ? listed.memories
              : Array.isArray(listed?.items)
                ? listed.items
                : [];
            const found = listItems.find(
              item =>
                item &&
                typeof item === 'object' &&
                (item as Record<string, unknown>).topicKey === topicKey &&
                typeof (item as Record<string, unknown>).id === 'string',
            ) as { id: string } | undefined;
            if (found?.id) {
              existingId = found.id;
            }
          }
          const payload = await capHooks.memoryAction({
            action: 'remember',
            ...(existingId ? { id: existingId } : {}),
            category: slot === 'persona' ? 'preference' : 'fact',
            content: `[core:${slot}] ${cleanContent}`,
            importance: 5,
            pinned: false,
          });
          return {
            fullResult: {
              ok: true,
              tool: 'manage_memory',
              data: {
                action: 'update_core',
                coreSlot: slot,
                topicKey,
                summary: ctx.en
                  ? `Updated Ordis core memory (${slot})`
                  : `已更新 Ordis 核心记忆区块（${slot}）`,
                payload,
              },
            },
          };
        } catch (err) {
          return {
            fullResult: {
              ok: false,
              tool: 'manage_memory',
              error: err instanceof Error ? err.message : String(err),
            },
          };
        }
      }
      const fullResult = await executeMemoryToolAction(rec, ctx.hooks?.capabilities, ctx.en);
      return { fullResult };
    },
  },
  {
    id: 'memory.manage_goals',
    toolName: 'manage_goals',
    domain: 'memory',
    safetyTier: 'safe_write',
    mutating: true,
    isMutatingCall: args => {
      const act = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'list';
      return act !== 'list';
    },
    description:
      'Manage Ordis persistent cross-time goals (list/create/complete/pause/delete): price watches against live WFM sell prices, farm/craft part targets against inventory & foundry, mastery rank targets, and custom goals.',
    promptSummaryEn:
      'List, create, complete, pause, or delete persistent cross-session goals (price watches, farm/craft targets, mastery targets).',
    promptSummaryZh:
      '查看、创建、完成、暂停或删除跨会话长期目标（价格蹲点、刷取/铸造部件进度、段位目标与自定义目标）。',
    inputSchema: manageGoalsSchema,
    formatCallSummary: (rec, en) => {
      const act = String(rec.action ?? 'list');
      const rawTitle = typeof rec.title === 'string' ? rec.title.trim() : '';
      if (act === 'create') {
        return rawTitle
          ? en
            ? `Creating Ordis goal: ${rawTitle}`
            : `创建长期追踪目标：${rawTitle}`
          : en
            ? 'Creating Ordis goal'
            : '创建长期追踪目标';
      }
      if (act === 'complete') return en ? 'Completing Ordis goal' : '标记长期目标完成';
      if (act === 'pause') return en ? 'Pausing Ordis goal' : '暂停长期目标追踪';
      if (act === 'delete') return en ? 'Deleting Ordis goal' : '删除长期追踪目标';
      return en ? 'Checking persistent Ordis goals' : '查看 Ordis 长期追踪目标';
    },
    execute: async (ctx, rawArgs) => {
      const fullResult = await executeGoalsToolAction(
        rawArgs as Record<string, unknown>,
        ctx.hooks?.capabilities,
        ctx.en,
      );
      return { fullResult };
    },
  },
  {
    id: 'memory.search_past_sessions',
    toolName: 'search_past_sessions',
    domain: 'memory',
    safetyTier: 'read',
    mutating: false,
    description:
      'Hybrid lexical + semantic search across past Ordis conversations for the current account, returning matching session titles, timestamps, and relevant message snippets.',
    promptSummaryEn:
      'Search past Ordis conversations by keyword or meaning to recall earlier builds, advice, or plans.',
    promptSummaryZh:
      '按关键词或语义混合检索历史 Ordis 对话，回溯之前聊过的配卡、交易方案或刷取计划。',
    inputSchema: searchPastSessionsSchema,
    formatCallSummary: (rec, en) => {
      const firstQuery = extractFirstQuery(rec);
      return firstQuery
        ? en
          ? `Searching past sessions: ${firstQuery}`
          : `检索历史对话：${firstQuery}`
        : en
          ? 'Searching past sessions'
          : '检索历史对话';
    },
    execute: async (ctx, rawArgs) => {
      const fullResult = await executeSearchPastSessionsToolAction(
        rawArgs as Record<string, unknown>,
        ctx.hooks?.capabilities,
        ctx.en,
      );
      return { fullResult };
    },
  },
  {
    id: 'vision.inspect_game_screen',
    toolName: 'inspect_game_screen',
    domain: 'app',
    safetyTier: 'read',
    mutating: false,
    description:
      'Consent-gated read-only screen capture tool. Checks Operator vision consent setting (fail-closed when off) before capturing the authorized Warframe or active foreground view.',
    promptSummaryEn:
      'Capture the authorized Warframe or foreground window when the Operator asks to inspect what is on screen (strictly gated by vision consent).',
    promptSummaryZh:
      '在指挥官要求看屏幕上的配卡/紫卡/遗物/交易界面时按授权抓取画面（默认关闭，严格受隐私授权开关限制）。',
    inputSchema: inspectGameScreenSchema,
    formatCallSummary: (rec, en) => {
      const focus = typeof rec.focus === 'string' && rec.focus.trim() ? rec.focus.trim() : 'general';
      return en
        ? `Inspecting authorized screen (${focus})`
        : `按授权读取当前画面（${focus}）`;
    },
    execute: async (ctx, rawArgs) => {
      const { fullResult, capturedImage } = await executeInspectGameScreenWithImage(
        rawArgs as Record<string, unknown>,
        ctx.hooks?.capabilities,
        ctx.en,
      );
      if (fullResult.ok && capturedImage) {
        return {
          fullResult,
          modelPayloadSource: {
            ...fullResult,
            __ordisMultimodalImage: capturedImage,
          },
        };
      }
      return { fullResult };
    },
  },
  {
    id: 'choreography.ordis_perform',
    toolName: 'ordis_perform',
    domain: 'choreography',
    safetyTier: 'safe_write',
    alwaysOn: false,
    mutating: false,
    description:
      'Direct the live Rive Ordis Sentinel desktop puppet with moods, preset actions (juggle, Grineer hoop dunk, screen bonk, Nova wormhole, glitch, spin), currency props, or custom 1-6 beat choreography sequences controlling 2.5D turnX, lookY, diveTilt, blink, and SFX.',
    promptSummaryEn:
      'Animate the live Rive Ordis desktop puppet with moods, preset actions, props, or 1-6 beat sequences.',
    promptSummaryZh: '直接编排桌面 Rive Ordis 人偶表演（表情、动作、道具或 1~6 拍自定义演出）。',
    inputSchema: ordisPerformSchema,
    formatCallSummary: (rec, en) => {
      const seqLen = Array.isArray(rec.sequence) ? rec.sequence.length : 0;
      if (seqLen > 1) {
        return en
          ? `Choreographing Ordis (${seqLen}-beat performance)`
          : `编排 Ordis 自定义演出（${seqLen} 拍动作）`;
      }
      const act = typeof rec.action === 'string' && rec.action !== 'none' ? rec.action : '';
      const mood = typeof rec.mood === 'string' ? rec.mood : '';
      const detail = [mood, act].filter(Boolean).join(' · ');
      return detail
        ? en
          ? `Ordis performing: ${detail}`
          : `Ordis 演出：${detail}`
        : en
          ? 'Directing Ordis puppet'
          : '操控 Ordis 人偶表演';
    },
    execute: async (ctx, rawArgs) => {
      const args = rawArgs as z.infer<typeof ordisPerformSchema>;
      const cue = buildDirectorCueFromToolArgs(args, 'tool');
      if (!cue) {
        return {
          fullResult: {
            ok: false,
            tool: 'ordis_perform',
            error: ctx.en
              ? 'Provide at least one mood, action, prop, axis override (turnX/lookY/diveTilt), or sequence beat.'
              : '请至少指定一个 mood、action、prop、轴向参数（turnX/lookY/diveTilt）或 sequence 动作节拍。',
          },
        };
      }
      ctx.runtime?.dispatchDirectorCue?.(cue);
      return {
        fullResult: {
          ok: true,
          tool: 'ordis_perform',
          data: {
            performed: true,
            cueId: cue.id,
            beats: cue.steps.length,
            steps: cue.steps,
          },
        },
      };
    },
  },
];
