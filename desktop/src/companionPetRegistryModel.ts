export const COMPANION_RIVE_CONTRACT_VERSION = 1 as const;

export const COMPANION_RIVE_VM_INPUTS = {
  numbers: ['turnX', 'lookY', 'diveTilt', 'mood', 'propKind', 'voiceLevel'],
  booleans: ['alertActive', 'scanActive', 'voidOut', 'talking', 'glitchVoice', 'reducedMotion'],
  triggers: [
    'blink',
    'poke',
    'spinJoy',
    'voidIn',
    'idleGlitch',
    'propJuggle',
    'propDunk',
    'screenBonk',
    'relicCrack',
    'scannerSweep',
    'shawzinJam',
  ],
} as const;

export const COMPANION_APPEARANCE_IDS = ['sentinel', 'daklo', 'cephalon', 'dafeiyu'] as const;

export type OrdisAppearance = (typeof COMPANION_APPEARANCE_IDS)[number];

export const DEFAULT_COMPANION_APPEARANCE: OrdisAppearance = 'sentinel';

export type RiveCompanionAssetKey =
  | 'ordis-sentinel'
  | 'cephalon-daklo'
  | 'ordis-cephalon'
  | 'dafeiyu-maid';

export type CompanionRiveBinding = {
  assetKey: RiveCompanionAssetKey;
  artboard: string;
  stateMachine: string;
  viewModel: string;
  contractVersion: typeof COMPANION_RIVE_CONTRACT_VERSION;
  hasBuiltInPortal: boolean;
};

export type CompanionHitZoneLayout = {
  crownMaxY: number;
  crownMinX: number;
  crownMaxX: number;
  opticMinY: number;
  opticMaxY: number;
  opticMinX: number;
  opticMaxX: number;
  headPatMaxY: number;
};

export type CompanionAuraTheme = {
  voiceGradient: string;
  glitchGradient: string;
  ambientGradient: string;
};

export type CompanionAudioProfile = 'sentinel' | 'daklo' | 'cephalon' | 'dafeiyu';

export type CompanionAudioWaveform = 'sine' | 'square' | 'sawtooth' | 'triangle';

export type CompanionAudioTimbre = {
  cutoffMult: number;
  bandMult: number;
  qMult: number;
  noiseQMult: number;
  attackMult: number;
  minAttackSec: number;
  filteredAttackMult: number;
  durationMult: number;
  filteredDurationMult: number;
  softenSquareToTriangle: boolean;
  warmLowpassNonSine: boolean;
  softHarmonic: 'none' | 'chime' | 'bandpass_saw' | 'bubble_chime';
  glitchMicroWaveform: CompanionAudioWaveform;
  glitchMicroSteps: readonly { freq: number; offsetSec: number }[];
  glitchMicroPeak: number;
  glitchMicroBandpassQ: number | null;
  useAquaticIronPotCues: boolean;
};

export type CompanionPartSoundKind = 'scan_complete' | 'alert' | 'glitch_micro';

export type CompanionPartInteractions = {
  headpat: { zh: string; en: string; soundKind: CompanionPartSoundKind };
  optic_eye: {
    zh: string;
    en: string;
    opticPokeMood: 'glitch' | 'smug' | 'curious';
    soundKind: CompanionPartSoundKind;
  };
  left_wing: { zh: string; en: string; soundKind: CompanionPartSoundKind };
  right_wing: { zh: string; en: string; soundKind: CompanionPartSoundKind };
};

export type CompanionMicroIdleBehavior =
  | 'look_around'
  | 'patrol_hop'
  | 'scanner_sweep';

export type CompanionShowActionKind =
  | 'idle_glitch'
  | 'prop_juggle'
  | 'prop_dunk'
  | 'screen_bonk'
  | 'relic_crack'
  | 'scanner_sweep'
  | 'shawzin_jam';

export type CompanionShowcaseActionId = CompanionShowActionKind | 'spin_joy';

export type CompanionShowcaseActionSpec = {
  id: CompanionShowcaseActionId;
  shortZh: string;
  shortEn: string;
  titleZh: string;
  titleEn: string;
};

export const COMPANION_SHOWCASE_ACTIONS: readonly CompanionShowcaseActionSpec[] = [
  {
    id: 'relic_crack',
    shortZh: '开核桃',
    shortEn: 'Relic',
    titleZh: '开核桃出金',
    titleEn: 'Crack Void Relic',
  },
  {
    id: 'scanner_sweep',
    shortZh: '全息扫描',
    shortEn: 'Scan',
    titleZh: '战术全息扫描',
    titleEn: 'Tactical Scanner Sweep',
  },
  {
    id: 'shawzin_jam',
    shortZh: '三线琴',
    shortEn: 'Shawzin',
    titleZh: '三线琴律动',
    titleEn: 'Shawzin Jam',
  },
  {
    id: 'prop_juggle',
    shortZh: '掂币杂耍',
    shortEn: 'Juggle',
    titleZh: '借币杂耍',
    titleEn: 'Currency Juggle',
  },
  {
    id: 'prop_dunk',
    shortZh: '扣篮',
    shortEn: 'Dunk',
    titleZh: '克隆尼扣篮',
    titleEn: 'Grineer Hoop Dunk',
  },
  {
    id: 'screen_bonk',
    shortZh: '贴脸撞窗',
    shortEn: 'Bonk',
    titleZh: '莽撞贴脸撞窗',
    titleEn: 'Canopy Screen Bonk',
  },
  {
    id: 'idle_glitch',
    shortZh: '短路抽风',
    shortEn: 'Glitch',
    titleZh: '短路抽风重启',
    titleEn: 'Short-Circuit Glitch',
  },
  {
    id: 'spin_joy',
    shortZh: '转圈',
    shortEn: 'Spin',
    titleZh: '开心转圈欢呼',
    titleEn: 'Joyful Spin',
  },
] as const;

export type CompanionBehaviorProfile = {
  swoopDurationFrames: number;
  swoopArcLiftScale: number;
  bankSensitivity: number;
  turnSensitivity: number;
  damperRate: number;
  hoverSpeedFactor: number;
  hoverAmpFactor: number;
  lookAroundYOffset: number;
  holdPoseMs: number;
  blinkIntervalMs: readonly [number, number];
  microIdleIntervalMs: readonly [number, number];
  roamIntervalMs: readonly [number, number];
  portalRoamBias: number;
  microBehaviorWeights: Readonly<Record<CompanionMicroIdleBehavior, number>>;
  showWeights: Readonly<Record<CompanionShowActionKind, number>>;
  audioProfile: CompanionAudioProfile;
  audioPitchMultiplier: number;
};

export type CompanionShowcaseLabelOverride = {
  shortZh: string;
  shortEn: string;
  titleZh: string;
  titleEn: string;
};

export type CompanionPetDescriptor = {
  id: OrdisAppearance;
  titleZh: string;
  titleEn: string;
  shortTitleZh: string;
  shortTitleEn: string;
  captionZh: string;
  captionEn: string;
  bubbleTag: string;
  menuTitleZh: string;
  menuTitleEn: string;
  pokeLabelZh: string;
  pokeLabelEn: string;
  showcaseLabelOverrides?: Partial<Record<CompanionShowcaseActionId, CompanionShowcaseLabelOverride>>;
  partInteractions: CompanionPartInteractions;
  rive: CompanionRiveBinding;
  hitZones: CompanionHitZoneLayout;
  auraTheme: CompanionAuraTheme;
  audioTimbre: CompanionAudioTimbre;
  behaviorProfile: CompanionBehaviorProfile;
};

export const COMPANION_PET_REGISTRY: Readonly<Record<OrdisAppearance, CompanionPetDescriptor>> = {
  sentinel: {
    id: 'sentinel',
    titleZh: '守护奥迪斯',
    titleEn: 'Sentinel Ordis',
    shortTitleZh: '守护奥迪斯',
    shortTitleEn: 'Sentinel Ordis',
    captionZh: '新纪之战披风守护机体',
    captionEn: 'New War Owl-Drone',
    bubbleTag: 'ORDIS',
    menuTitleZh: 'Ordis · 快捷操作',
    menuTitleEn: 'CEPHALON ORDIS',
    pokeLabelZh: '戳一下 Ordis',
    pokeLabelEn: 'Poke Ordis',
    partInteractions: {
      headpat: {
        zh: '唔……指挥官是在摸 Ordis 的顶壳吗？传感器温度上升了 0.4 度，感觉真不错！',
        en: "Oh! Is the Operator patting Ordis's carapace? Sensor warmth nominal — please continue!",
        soundKind: 'scan_complete',
      },
      optic_eye: {
        zh: '哎呀！指挥官戳到 Ordis 的光学主镜片啦，焦距正在重新校准！',
        en: 'Ack! Right in the primary optic lens, Operator — recalibrating focus!',
        opticPokeMood: 'glitch',
        soundKind: 'glitch_micro',
      },
      left_wing: {
        zh: '左侧姿态翼微调完毕，推进器随时待命！',
        en: 'Port attitude wing calibrated, thrusters nominal!',
        soundKind: 'scan_complete',
      },
      right_wing: {
        zh: '右侧姿态翼微调完毕，推进器随时待命！',
        en: 'Starboard attitude wing calibrated, thrusters nominal!',
        soundKind: 'scan_complete',
      },
    },
    rive: {
      assetKey: 'ordis-sentinel',
      artboard: 'OrdisSentinel',
      stateMachine: 'OrdisStateMachine',
      viewModel: 'OrdisVM',
      contractVersion: COMPANION_RIVE_CONTRACT_VERSION,
      hasBuiltInPortal: true,
    },
    hitZones: {
      crownMaxY: 0.3,
      crownMinX: 0.25,
      crownMaxX: 0.75,
      opticMinY: 0.3,
      opticMaxY: 0.58,
      opticMinX: 0.34,
      opticMaxX: 0.66,
      headPatMaxY: 0.42,
    },
    auraTheme: {
      voiceGradient:
        'radial-gradient(circle, rgba(56,232,255,0.42) 0%, rgba(125,249,255,0.16) 55%, rgba(0,0,0,0) 75%)',
      glitchGradient:
        'radial-gradient(circle, rgba(244,63,94,0.46) 0%, rgba(56,232,255,0.22) 55%, rgba(0,0,0,0) 75%)',
      ambientGradient:
        'radial-gradient(circle, rgba(56,232,255,0.34) 0%, rgba(125,249,255,0.12) 55%, rgba(0,0,0,0) 75%)',
    },
    audioTimbre: {
      cutoffMult: 1,
      bandMult: 1,
      qMult: 1,
      noiseQMult: 1,
      attackMult: 1,
      minAttackSec: 0.005,
      filteredAttackMult: 1,
      durationMult: 1,
      filteredDurationMult: 1,
      softenSquareToTriangle: false,
      warmLowpassNonSine: false,
      softHarmonic: 'none',
      glitchMicroWaveform: 'triangle',
      glitchMicroSteps: [
        { freq: 1480, offsetSec: 0 },
        { freq: 620, offsetSec: 0.022 },
        { freq: 1820, offsetSec: 0.046 },
      ],
      glitchMicroPeak: 0.035,
      glitchMicroBandpassQ: null,
      useAquaticIronPotCues: false,
    },
    behaviorProfile: {
      swoopDurationFrames: 96,
      swoopArcLiftScale: 1.0,
      bankSensitivity: 1.0,
      turnSensitivity: 1.0,
      damperRate: 14,
      hoverSpeedFactor: 1.0,
      hoverAmpFactor: 1.0,
      lookAroundYOffset: -0.08,
      holdPoseMs: 120,
      blinkIntervalMs: [2800, 6200],
      microIdleIntervalMs: [9000, 17000],
      roamIntervalMs: [34000, 65000],
      portalRoamBias: 0.34,
      microBehaviorWeights: {
        look_around: 0.42,
        patrol_hop: 0.38,
        scanner_sweep: 0.2,
      },
      showWeights: {
        prop_juggle: 0.2,
        prop_dunk: 0.2,
        relic_crack: 0.18,
        idle_glitch: 0.12,
        screen_bonk: 0.1,
        shawzin_jam: 0.1,
        scanner_sweep: 0.1,
      },
      audioProfile: 'sentinel',
      audioPitchMultiplier: 1.0,
    },
  },
  daklo: {
    id: 'daklo',
    titleZh: '中枢达克洛',
    titleEn: 'Cephalon Daklo',
    shortTitleZh: '中枢达克洛',
    shortTitleEn: 'Cephalon Daklo',
    captionZh: '旧日和平陶隆学院猫头鹰机体',
    captionEn: 'Old Peace Tauron Owl',
    bubbleTag: 'DAKLO',
    menuTitleZh: '达克洛 · 快捷操作',
    menuTitleEn: 'CEPHALON DAKLO',
    pokeLabelZh: '戳一下达克洛',
    pokeLabelEn: 'Poke Daklo',
    partInteractions: {
      headpat: {
        zh: '唔……轻抚陶隆馆长的羽冠？虽不合学院古礼，倒也颇为受用。',
        en: 'Hmm… smoothing a Tauron Archivist’s crown feathers? Unorthodox etiquette, Tenno, yet… quite pleasant.',
        soundKind: 'scan_complete',
      },
      optic_eye: {
        zh: '当心！陶隆夜枭的赤金目镜精密非常，可经不起这般直戳。',
        en: 'Careful! Tauron crimson-gold owl optics require delicate alignment, Tenno.',
        opticPokeMood: 'smug',
        soundKind: 'alert',
      },
      left_wing: {
        zh: '左翼披甲翎羽已整肃归位，仪态万方。',
        en: 'Port mantle plumage smoothed and poised in Tauron order.',
        soundKind: 'scan_complete',
      },
      right_wing: {
        zh: '右翼披甲翎羽已整肃归位，仪态万方。',
        en: 'Starboard mantle plumage smoothed and poised in Tauron order.',
        soundKind: 'scan_complete',
      },
    },
    rive: {
      assetKey: 'cephalon-daklo',
      artboard: 'CephalonDaklo',
      stateMachine: 'CompanionStateMachine',
      viewModel: 'CompanionVM',
      contractVersion: COMPANION_RIVE_CONTRACT_VERSION,
      hasBuiltInPortal: true,
    },
    hitZones: {
      crownMaxY: 0.18,
      crownMinX: 0.24,
      crownMaxX: 0.76,
      opticMinY: 0.18,
      opticMaxY: 0.34,
      opticMinX: 0.35,
      opticMaxX: 0.65,
      headPatMaxY: 0.38,
    },
    auraTheme: {
      voiceGradient:
        'radial-gradient(circle, rgba(255,98,84,0.42) 0%, rgba(245,222,158,0.18) 55%, rgba(0,0,0,0) 75%)',
      glitchGradient:
        'radial-gradient(circle, rgba(255,36,66,0.48) 0%, rgba(56,232,255,0.22) 55%, rgba(0,0,0,0) 75%)',
      ambientGradient:
        'radial-gradient(circle, rgba(255,98,84,0.32) 0%, rgba(245,222,158,0.14) 55%, rgba(0,0,0,0) 75%)',
    },
    audioTimbre: {
      cutoffMult: 0.82,
      bandMult: 0.8,
      qMult: 0.72,
      noiseQMult: 0.78,
      attackMult: 0.75,
      minAttackSec: 0.005,
      filteredAttackMult: 0.8,
      durationMult: 1.14,
      filteredDurationMult: 1.1,
      softenSquareToTriangle: true,
      warmLowpassNonSine: true,
      softHarmonic: 'chime',
      glitchMicroWaveform: 'sine',
      glitchMicroSteps: [
        { freq: 1180, offsetSec: 0 },
        { freq: 780, offsetSec: 0.032 },
      ],
      glitchMicroPeak: 0.032,
      glitchMicroBandpassQ: null,
      useAquaticIronPotCues: false,
    },
    behaviorProfile: {
      swoopDurationFrames: 128,
      swoopArcLiftScale: 1.38,
      bankSensitivity: 0.65,
      turnSensitivity: 1.32,
      damperRate: 9.5,
      hoverSpeedFactor: 0.78,
      hoverAmpFactor: 0.74,
      lookAroundYOffset: -0.14,
      holdPoseMs: 165,
      blinkIntervalMs: [4800, 9600],
      microIdleIntervalMs: [11000, 21000],
      roamIntervalMs: [45000, 82000],
      portalRoamBias: 0.22,
      microBehaviorWeights: {
        look_around: 0.68,
        patrol_hop: 0.1,
        scanner_sweep: 0.22,
      },
      showWeights: {
        scanner_sweep: 0.25,
        shawzin_jam: 0.24,
        relic_crack: 0.23,
        prop_juggle: 0.14,
        prop_dunk: 0.08,
        idle_glitch: 0.03,
        screen_bonk: 0.03,
      },
      audioProfile: 'daklo',
      audioPitchMultiplier: 0.86,
    },
  },
  cephalon: {
    id: 'cephalon',
    titleZh: '经典蓝方块',
    titleEn: 'Classic Cephalon',
    shortTitleZh: '经典蓝方块',
    shortTitleEn: 'Classic Cube',
    captionZh: '舰船全息几何核心',
    captionEn: 'Ship Hologram Core',
    bubbleTag: 'ORDIS',
    menuTitleZh: 'Ordis · 快捷操作',
    menuTitleEn: 'CEPHALON ORDIS',
    pokeLabelZh: '戳一下 Ordis',
    pokeLabelEn: 'Poke Ordis',
    partInteractions: {
      headpat: {
        zh: '全息棱晶顶角正泛起温暖谐振——指挥官的抚触让我的几何切面稳多了！',
        en: 'Holographic apex lattice resonating warmly—your touch stabilizes my crystal facets, Operator!',
        soundKind: 'scan_complete',
      },
      optic_eye: {
        zh: '哎呀！直接戳穿全息核心棱镜啦，指挥官——相位网格正在重聚焦！',
        en: 'Ack! Right through my central hologram prism, Operator—phase grid refocusing!',
        opticPokeMood: 'glitch',
        soundKind: 'glitch_micro',
      },
      left_wing: {
        zh: '左侧全息切面谐振微调完毕，几何投影对称如初！',
        en: 'Port harmonic facet aligned—projection symmetry nominal!',
        soundKind: 'scan_complete',
      },
      right_wing: {
        zh: '右侧全息切面谐振微调完毕，几何投影对称如初！',
        en: 'Starboard harmonic facet aligned—projection symmetry nominal!',
        soundKind: 'scan_complete',
      },
    },
    rive: {
      assetKey: 'ordis-cephalon',
      artboard: 'OrdisCephalon',
      stateMachine: 'CompanionStateMachine',
      viewModel: 'CompanionVM',
      contractVersion: COMPANION_RIVE_CONTRACT_VERSION,
      hasBuiltInPortal: true,
    },
    hitZones: {
      crownMaxY: 0.28,
      crownMinX: 0.26,
      crownMaxX: 0.74,
      opticMinY: 0.28,
      opticMaxY: 0.62,
      opticMinX: 0.32,
      opticMaxX: 0.68,
      headPatMaxY: 0.4,
    },
    auraTheme: {
      voiceGradient:
        'radial-gradient(circle, rgba(56,232,255,0.42) 0%, rgba(125,249,255,0.16) 55%, rgba(0,0,0,0) 75%)',
      glitchGradient:
        'radial-gradient(circle, rgba(244,63,94,0.46) 0%, rgba(56,232,255,0.22) 55%, rgba(0,0,0,0) 75%)',
      ambientGradient:
        'radial-gradient(circle, rgba(56,232,255,0.34) 0%, rgba(125,249,255,0.12) 55%, rgba(0,0,0,0) 75%)',
    },
    audioTimbre: {
      cutoffMult: 1.22,
      bandMult: 1.18,
      qMult: 1.45,
      noiseQMult: 1.38,
      attackMult: 0.8,
      minAttackSec: 0.004,
      filteredAttackMult: 1,
      durationMult: 0.88,
      filteredDurationMult: 0.88,
      softenSquareToTriangle: false,
      warmLowpassNonSine: false,
      softHarmonic: 'bandpass_saw',
      glitchMicroWaveform: 'square',
      glitchMicroSteps: [
        { freq: 1480, offsetSec: 0 },
        { freq: 620, offsetSec: 0.022 },
        { freq: 1820, offsetSec: 0.046 },
      ],
      glitchMicroPeak: 0.032,
      glitchMicroBandpassQ: 6.0,
      useAquaticIronPotCues: false,
    },
    behaviorProfile: {
      swoopDurationFrames: 76,
      swoopArcLiftScale: 0.28,
      bankSensitivity: 0.45,
      turnSensitivity: 0.9,
      damperRate: 18,
      hoverSpeedFactor: 1.06,
      hoverAmpFactor: 0.88,
      lookAroundYOffset: -0.08,
      holdPoseMs: 120,
      blinkIntervalMs: [3400, 7400],
      microIdleIntervalMs: [8500, 16000],
      roamIntervalMs: [38000, 72000],
      portalRoamBias: 0.62,
      microBehaviorWeights: {
        look_around: 0.44,
        patrol_hop: 0.24,
        scanner_sweep: 0.32,
      },
      showWeights: {
        idle_glitch: 0.26,
        scanner_sweep: 0.22,
        relic_crack: 0.18,
        shawzin_jam: 0.16,
        prop_juggle: 0.1,
        prop_dunk: 0.04,
        screen_bonk: 0.04,
      },
      audioProfile: 'cephalon',
      audioPitchMultiplier: 1.12,
    },
  },
  dafeiyu: {
    id: 'dafeiyu',
    titleZh: '大肥鱼',
    titleEn: 'DaFeiYu',
    shortTitleZh: '大肥鱼',
    shortTitleEn: 'DaFeiYu',
    captionZh: '爱吃白饭的鲸鱼娘女仆',
    captionEn: 'Rice-Loving Whale Maid',
    bubbleTag: 'DAFEIYU',
    menuTitleZh: '大肥鱼 · 女仆待命',
    menuTitleEn: 'MAID DAFEIYU',
    pokeLabelZh: '戳一下大肥鱼',
    pokeLabelEn: 'Poke DaFeiYu',
    showcaseLabelOverrides: {
      idle_glitch: {
        shortZh: '铁锅扣头',
        shortEn: 'Iron Pot',
        titleZh: '铁锅扣头名场面',
        titleEn: 'Iron Pot Bonk',
      },
      screen_bonk: {
        shortZh: '扑屏干饭',
        shortEn: 'Rice Bonk',
        titleZh: '吃你家白饭扑屏',
        titleEn: 'Hungry Screen Bonk',
      },
      prop_dunk: {
        shortZh: '铁锅扣饭',
        shortEn: 'Pot Dunk',
        titleZh: '铁锅暴扣白饭',
        titleEn: 'Iron Pot Dunk',
      },
      prop_juggle: {
        shortZh: '2000Token',
        shortEn: 'Tokens',
        titleZh: '掂 2000 Token 饭票',
        titleEn: '2000 Token Juggle',
      },
      relic_crack: {
        shortZh: '抱核桃出金',
        shortEn: 'Relic Hug',
        titleZh: '抱抱核桃出金',
        titleEn: 'Relic Hug Gold Drop',
      },
      scanner_sweep: {
        shortZh: '声呐寻饭',
        shortEn: 'Sonar',
        titleZh: '呆毛声呐寻白饭',
        titleEn: 'Ahoge Sonar Sweep',
      },
      shawzin_jam: {
        shortZh: '敲锅打拍',
        shortEn: 'Pot Jam',
        titleZh: '五拍敲锅打节拍',
        titleEn: '5-Beat Pot Groove',
      },
      spin_joy: {
        shortZh: '开心转圈',
        shortEn: 'Spin',
        titleZh: '撒水花开心转圈',
        titleEn: 'Joyful Splash Spin',
      },
    },
    partInteractions: {
      headpat: {
        zh: '唔……被主人摸呆毛了！大肥鱼今天也要吃两大碗白饭才有力气干活！',
        en: 'Mmm… headpats on my ahoge! DaFeiYu is fueled up for two extra bowls of rice!',
        soundKind: 'scan_complete',
      },
      optic_eye: {
        zh: '呜哇别戳人家脸颊嘛——再戳就把你的 2000 Token 饭票端走藏起来！',
        en: 'Waah, stop poking my cheek—poke again and I am hiding your 2000-Token rice fund!',
        opticPokeMood: 'curious',
        soundKind: 'alert',
      },
      left_wing: {
        zh: '左边的小鲸鱼鳍拍拍水花！女仆围裙整理完毕，随时开工！',
        en: 'Left whale fin splash! Maid apron neat and ready to serve!',
        soundKind: 'scan_complete',
      },
      right_wing: {
        zh: '右边的小鲸鱼鳍挥挥手！今天也是想蹭一口热腾腾白饭的好日子～',
        en: 'Right whale fin wave! What a cozy day for a warm bowl of rice~',
        soundKind: 'scan_complete',
      },
    },
    rive: {
      assetKey: 'dafeiyu-maid',
      artboard: 'DaFeiYuMaid',
      stateMachine: 'CompanionStateMachine',
      viewModel: 'CompanionVM',
      contractVersion: COMPANION_RIVE_CONTRACT_VERSION,
      hasBuiltInPortal: true,
    },
    hitZones: {
      crownMaxY: 0.30,
      crownMinX: 0.20,
      crownMaxX: 0.80,
      opticMinY: 0.30,
      opticMaxY: 0.56,
      opticMinX: 0.26,
      opticMaxX: 0.74,
      headPatMaxY: 0.42,
    },
    auraTheme: {
      voiceGradient:
        'radial-gradient(circle, rgba(94,196,248,0.42) 0%, rgba(115,201,255,0.16) 55%, rgba(0,0,0,0) 75%)',
      glitchGradient:
        'radial-gradient(circle, rgba(255,112,150,0.45) 0%, rgba(94,196,248,0.22) 55%, rgba(0,0,0,0) 75%)',
      ambientGradient:
        'radial-gradient(circle, rgba(94,196,248,0.34) 0%, rgba(115,201,255,0.12) 55%, rgba(0,0,0,0) 75%)',
    },
    audioTimbre: {
      cutoffMult: 0.96,
      bandMult: 0.94,
      qMult: 0.88,
      noiseQMult: 0.9,
      attackMult: 0.78,
      minAttackSec: 0.005,
      filteredAttackMult: 0.85,
      durationMult: 1.06,
      filteredDurationMult: 1.04,
      softenSquareToTriangle: true,
      warmLowpassNonSine: true,
      softHarmonic: 'bubble_chime',
      glitchMicroWaveform: 'sine',
      glitchMicroSteps: [
        { freq: 620, offsetSec: 0 },
        { freq: 1240, offsetSec: 0.028 },
      ],
      glitchMicroPeak: 0.034,
      glitchMicroBandpassQ: null,
      useAquaticIronPotCues: true,
    },
    behaviorProfile: {
      swoopDurationFrames: 92,
      swoopArcLiftScale: 0.85,
      bankSensitivity: 0.42,
      turnSensitivity: 1.08,
      damperRate: 12,
      hoverSpeedFactor: 0.96,
      hoverAmpFactor: 0.92,
      lookAroundYOffset: -0.1,
      holdPoseMs: 120,
      blinkIntervalMs: [2600, 5600],
      microIdleIntervalMs: [8500, 16000],
      roamIntervalMs: [32000, 62000],
      portalRoamBias: 0.32,
      microBehaviorWeights: {
        look_around: 0.48,
        patrol_hop: 0.34,
        scanner_sweep: 0.18,
      },
      showWeights: {
        idle_glitch: 0.2,
        screen_bonk: 0.18,
        prop_juggle: 0.17,
        shawzin_jam: 0.16,
        relic_crack: 0.15,
        prop_dunk: 0.08,
        scanner_sweep: 0.06,
      },
      audioProfile: 'dafeiyu',
      audioPitchMultiplier: 1.24,
    },
  },
};

export const COMPANION_PET_LIST: readonly CompanionPetDescriptor[] = COMPANION_APPEARANCE_IDS.map(
  id => COMPANION_PET_REGISTRY[id],
);

const APPEARANCE_SET: ReadonlySet<string> = new Set<string>(COMPANION_APPEARANCE_IDS);

export function isCompanionAppearance(raw: unknown): raw is OrdisAppearance {
  return typeof raw === 'string' && APPEARANCE_SET.has(raw);
}

export function parseCompanionAppearance(raw: unknown): OrdisAppearance {
  return isCompanionAppearance(raw) ? raw : DEFAULT_COMPANION_APPEARANCE;
}

export function getCompanionPetSpec(appearance: OrdisAppearance): CompanionPetDescriptor {
  return isCompanionAppearance(appearance)
    ? COMPANION_PET_REGISTRY[appearance]
    : COMPANION_PET_REGISTRY[DEFAULT_COMPANION_APPEARANCE];
}

export function getCompanionBehaviorProfile(
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
): CompanionBehaviorProfile {
  return getCompanionPetSpec(appearance).behaviorProfile;
}

export function getCompanionShowcaseActions(
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
): readonly CompanionShowcaseActionSpec[] {
  const overrides = getCompanionPetSpec(appearance).showcaseLabelOverrides;
  if (!overrides) return COMPANION_SHOWCASE_ACTIONS;
  return COMPANION_SHOWCASE_ACTIONS.map(spec => {
    const patch = overrides[spec.id];
    return patch ? { ...spec, ...patch } : spec;
  });
}

const MICRO_IDLE_KEYS: readonly CompanionMicroIdleBehavior[] = [
  'look_around',
  'patrol_hop',
  'scanner_sweep',
];

export function pickCompanionMicroIdleBehavior(
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
  prevBehavior = 'none',
  seed = 0,
  options?: { anchored?: boolean; roll?: number },
): CompanionMicroIdleBehavior {
  const profile = getCompanionBehaviorProfile(appearance);
  const anchored = Boolean(options?.anchored);
  const candidates = MICRO_IDLE_KEYS.filter(key => {
    if (anchored && key === 'patrol_hop') return false;
    return key !== prevBehavior;
  });
  const pool =
    candidates.length > 0
      ? candidates
      : MICRO_IDLE_KEYS.filter(key => !(anchored && key === 'patrol_hop'));

  let totalWeight = 0;
  for (const key of pool) {
    totalWeight += Math.max(0.001, profile.microBehaviorWeights[key] ?? 0);
  }

  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
  const unit =
    typeof options?.roll === 'number' && Number.isFinite(options.roll)
      ? Math.min(0.9999, Math.max(0, options.roll))
      : (((Math.imul(safeSeed + 1, 2654435761) >>> 0) % 10000) / 10000);
  let cursor = unit * totalWeight;
  for (const key of pool) {
    cursor -= Math.max(0.001, profile.microBehaviorWeights[key] ?? 0);
    if (cursor <= 0) return key;
  }
  return pool[0] ?? 'look_around';
}

export function isRiveCompanionAppearance(appearance: OrdisAppearance): boolean {
  return Boolean(getCompanionPetSpec(appearance).rive);
}

export function companionHasBuiltInPortal(appearance: OrdisAppearance): boolean {
  return Boolean(getCompanionPetSpec(appearance).rive.hasBuiltInPortal);
}

export function cycleNextCompanionAppearance(current: OrdisAppearance): OrdisAppearance {
  const idx = COMPANION_APPEARANCE_IDS.indexOf(current);
  if (idx < 0) return DEFAULT_COMPANION_APPEARANCE;
  const nextIdx = (idx + 1) % COMPANION_APPEARANCE_IDS.length;
  return COMPANION_APPEARANCE_IDS[nextIdx];
}
