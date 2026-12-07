import type { InputContextKind } from './inputContexts.ts';

export type KeybindingSection = 'navigation' | 'aiming' | 'stroke' | 'camera' | 'social' | 'equipment' | 'utility';

export interface KeybindingHelpRow {
  readonly kbdLabel: string;
  readonly helpDesc: string;
  readonly section: KeybindingSection;
}

export interface KeybindingEntry {
  readonly id: string;
  readonly codes: readonly string[];
  readonly contexts: readonly InputContextKind[];
  readonly kbdLabel: string;
  readonly helpDesc: string;
  readonly section: KeybindingSection;
  readonly tooltip?: string;
  readonly helpGroup?: {
    readonly id: string;
    readonly kbdLabel: string;
    readonly helpDesc: string;
  };
  readonly spectatorHelp?: {
    readonly kbdLabel: string;
    readonly helpDesc: string;
  };
}

const TABLE_CONTEXTS: readonly InputContextKind[] = ['place', 'walk', 'aimDown', 'overhead', 'watch'];
const ALL_CONTEXTS: readonly InputContextKind[] = ['menu', 'place', 'walk', 'aimDown', 'overhead', 'watch'];
const AIM_CONTEXTS: readonly InputContextKind[] = ['aimDown', 'overhead'];

export const KEYBINDINGS = [
  {
    id: 'walkMove',
    codes: ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'],
    contexts: ['walk'],
    kbdLabel: 'W A S D / 拖拽',
    helpDesc: '默认站立持杆环视漫游，直接查看皮头磨损与巧粉，按 T 随时擦粉',
    section: 'navigation',
    spectatorHelp: {
      kbdLabel: 'W A S D / 拖拽',
      helpDesc: '环视模式下在球厅内自由漫游与观察',
    },
  },
  {
    id: 'enterAimDown',
    codes: ['KeyE', 'Space'],
    contexts: ['walk'],
    kbdLabel: '2 / Space / E',
    helpDesc: '从当前站位与视线伏身切入瞄准；再按 1 或 2 起身回到站立',
    section: 'navigation',
  },
  {
    id: 'aimTurn',
    codes: ['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight'],
    contexts: AIM_CONTEXTS,
    kbdLabel: '左键拖拽 / A D',
    helpDesc: '伏身瞄准与视线高度（按住 Alt 精调）；右键拖拽侧身观察袋口',
    section: 'aiming',
  },
  {
    id: 'fineAim',
    codes: ['AltLeft', 'AltRight'],
    contexts: AIM_CONTEXTS,
    kbdLabel: 'Alt',
    helpDesc: '按住进入慢速精调瞄准',
    section: 'aiming',
    tooltip: '慢速精调 (Alt)',
  },
  {
    id: 'shiftPullStroke',
    codes: ['ShiftLeft', 'ShiftRight'],
    contexts: AIM_CONTEXTS,
    kbdLabel: 'Shift + 鼠标后拉',
    helpDesc: '按住 Shift 向下拉动鼠标蓄力，松开 Shift 出杆；推回起点或右键 / Esc 取消',
    section: 'stroke',
  },
  {
    id: 'spaceChargeStroke',
    codes: ['Space'],
    contexts: AIM_CONTEXTS,
    kbdLabel: '拉杆 / Space',
    helpDesc: '拖动左侧拉杆或长按 Space 蓄力松开出杆，右键或 Esc 取消',
    section: 'stroke',
  },
  {
    id: 'sightFocus',
    codes: ['KeyF'],
    contexts: ['aimDown'],
    kbdLabel: 'F',
    helpDesc: '贴杆聚焦瞄准',
    section: 'aiming',
    tooltip: '贴杆聚焦 (F)',
    helpGroup: {
      id: 'focus-feather',
      kbdLabel: 'F / C',
      helpDesc: '贴杆聚焦瞄准 / 试杆预演节奏',
    },
  },
  {
    id: 'feather',
    codes: ['KeyC'],
    contexts: ['aimDown'],
    kbdLabel: 'C',
    helpDesc: '试杆预演节奏',
    section: 'aiming',
    tooltip: '试杆预演 (C)',
    helpGroup: {
      id: 'focus-feather',
      kbdLabel: 'F / C',
      helpDesc: '贴杆聚焦瞄准 / 试杆预演节奏',
    },
  },
  {
    id: 'cycleRest',
    codes: ['KeyG'],
    contexts: AIM_CONTEXTS,
    kbdLabel: 'G',
    helpDesc: '切换手架 / 架杆器（自动 · 架杆 · 徒手）',
    section: 'equipment',
    tooltip: '切换手架/架杆器 (G)',
  },
  {
    id: 'adjustSpin',
    codes: ['KeyI', 'KeyJ', 'KeyK', 'KeyL'],
    contexts: AIM_CONTEXTS,
    kbdLabel: 'I J K L',
    helpDesc: '调整高低杆与左右塞',
    section: 'aiming',
    helpGroup: {
      id: 'spin',
      kbdLabel: 'I J K L / X',
      helpDesc: '调整高低杆与左右塞 / 归中',
    },
  },
  {
    id: 'resetSpin',
    codes: ['KeyX'],
    contexts: AIM_CONTEXTS,
    kbdLabel: 'X',
    helpDesc: '重置击球点归中',
    section: 'aiming',
    tooltip: '重置中心球 (X)',
    helpGroup: {
      id: 'spin',
      kbdLabel: 'I J K L / X',
      helpDesc: '调整高低杆与左右塞 / 归中',
    },
  },
  {
    id: 'adjustElevation',
    codes: ['KeyQ', 'KeyE'],
    contexts: AIM_CONTEXTS,
    kbdLabel: 'Q / E',
    helpDesc: '伏身时抬高 / 降低球杆仰角',
    section: 'aiming',
  },
  {
    id: 'autoPlace',
    codes: ['Enter'],
    contexts: ['place', 'overhead'],
    kbdLabel: 'Enter',
    helpDesc: '自由球摆球时自动落到标准开球位',
    section: 'utility',
    tooltip: '自动摆球 (Enter)',
  },
  {
    id: 'stanceWalk',
    codes: ['Digit1'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: '1',
    helpDesc: '站立环视',
    section: 'camera',
    tooltip: '站立环视 (1)',
    helpGroup: {
      id: 'stances',
      kbdLabel: '1 / 2 / Tab / V',
      helpDesc: '站立环视 / 伏身瞄准（等待时切导播）/ 俯视全局',
    },
  },
  {
    id: 'stancePrimary',
    codes: ['Digit2'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: '2',
    helpDesc: '伏身瞄准（等待或观战时切导播视角）',
    section: 'camera',
    tooltip: '伏身瞄准 (2 切换)',
    helpGroup: {
      id: 'stances',
      kbdLabel: '1 / 2 / Tab / V',
      helpDesc: '站立环视 / 伏身瞄准（等待时切导播）/ 俯视全局',
    },
  },
  {
    id: 'toggleOverhead',
    codes: ['Tab', 'KeyV'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: 'Tab / V',
    helpDesc: '切换俯视全局视角',
    section: 'camera',
    tooltip: '俯视全局 (Tab / V)',
    helpGroup: {
      id: 'stances',
      kbdLabel: '1 / 2 / Tab / V',
      helpDesc: '站立环视 / 伏身瞄准（等待时切导播）/ 俯视全局',
    },
    spectatorHelp: {
      kbdLabel: '1 / 2 / Tab / V',
      helpDesc: '切换环视 / 导播视角 / 俯视全局',
    },
  },
  {
    id: 'chalkTip',
    codes: ['KeyT'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: 'T',
    helpDesc: '擦拭皮头巧粉恢复咬合',
    section: 'equipment',
    tooltip: '擦巧粉 (T)',
  },
  {
    id: 'cycleBridgeAccessory',
    codes: ['KeyH'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: 'H',
    helpDesc: '切换手架手套 / 配饰',
    section: 'equipment',
    helpGroup: {
      id: 'cosmetics',
      kbdLabel: 'H / B',
      helpDesc: '切换手架手套配饰 / 切换球杆外观款式',
    },
  },
  {
    id: 'cycleCueStyle',
    codes: ['KeyB'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: 'B',
    helpDesc: '切换球杆外观款式',
    section: 'equipment',
    helpGroup: {
      id: 'cosmetics',
      kbdLabel: 'H / B',
      helpDesc: '切换手架手套配饰 / 切换球杆外观款式',
    },
  },
  {
    id: 'emoteHurry',
    codes: ['Digit5'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: '5',
    helpDesc: '发送表情：催促',
    section: 'social',
    tooltip: '催促 (5)',
    helpGroup: {
      id: 'emotes',
      kbdLabel: '5 - 9',
      helpDesc: '发送表情（催促 / 嘲讽 / 鼓掌 / 摊手 / 摆手致歉）',
    },
  },
  {
    id: 'emoteTaunt',
    codes: ['Digit6'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: '6',
    helpDesc: '发送表情：嘲讽',
    section: 'social',
    tooltip: '嘲讽 (6)',
    helpGroup: {
      id: 'emotes',
      kbdLabel: '5 - 9',
      helpDesc: '发送表情（催促 / 嘲讽 / 鼓掌 / 摊手 / 摆手致歉）',
    },
  },
  {
    id: 'emoteApplaud',
    codes: ['Digit7'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: '7',
    helpDesc: '发送表情：鼓掌',
    section: 'social',
    tooltip: '鼓掌 (7)',
    helpGroup: {
      id: 'emotes',
      kbdLabel: '5 - 9',
      helpDesc: '发送表情（催促 / 嘲讽 / 鼓掌 / 摊手 / 摆手致歉）',
    },
  },
  {
    id: 'emoteShrug',
    codes: ['Digit8'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: '8',
    helpDesc: '发送表情：摊手',
    section: 'social',
    tooltip: '摊手 (8)',
    helpGroup: {
      id: 'emotes',
      kbdLabel: '5 - 9',
      helpDesc: '发送表情（催促 / 嘲讽 / 鼓掌 / 摊手 / 摆手致歉）',
    },
  },
  {
    id: 'emoteApologize',
    codes: ['Digit9'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: '9',
    helpDesc: '发送表情：摆手致歉（运气球致歉）',
    section: 'social',
    tooltip: '摆手致歉 (9)',
    helpGroup: {
      id: 'emotes',
      kbdLabel: '5 - 9',
      helpDesc: '发送表情（催促 / 嘲讽 / 鼓掌 / 摊手 / 摆手致歉）',
    },
  },
  {
    id: 'disruptSmoke',
    codes: ['BracketLeft'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: '[',
    helpDesc: '回合外干扰：进入吐烟选向，选定方向后向目标球旁吐浓烟',
    section: 'social',
    tooltip: '点击进入吐烟选向，再用鼠标选定方向后吐烟 ([)',
    helpGroup: {
      id: 'disrupt',
      kbdLabel: '[ / ]',
      helpDesc: '回合外干扰：进入吐烟选向后向目标球旁吐浓烟 / 袋口抖蓝粉（共擦粉余量）',
    },
  },
  {
    id: 'disruptChalkDust',
    codes: ['BracketRight'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: ']',
    helpDesc: '回合外干扰：袋口狂磕巧克块抖出蓝粉雾（与擦粉共用余量）',
    section: 'social',
    tooltip: '走到袋口狂磕巧克块抖出蓝粉雾（与擦粉共用余量，用完不可擦粉）(])',
    helpGroup: {
      id: 'disrupt',
      kbdLabel: '[ / ]',
      helpDesc: '回合外干扰：进入吐烟选向后向目标球旁吐浓烟 / 袋口抖蓝粉（共擦粉余量）',
    },
  },
  {
    id: 'replayShot',
    codes: ['KeyR'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: 'R',
    helpDesc: '回放上一杆击球过程',
    section: 'utility',
    tooltip: '回放上一杆 (R)',
    helpGroup: {
      id: 'replay-undo',
      kbdLabel: 'R / Z',
      helpDesc: '回放上一杆 / 练习模式撤销',
    },
    spectatorHelp: {
      kbdLabel: 'R',
      helpDesc: '回放上一杆击球过程',
    },
  },
  {
    id: 'undoPractice',
    codes: ['KeyZ'],
    contexts: TABLE_CONTEXTS,
    kbdLabel: 'Z',
    helpDesc: '练习模式撤销上一杆',
    section: 'utility',
    tooltip: '撤销上一杆 (Z)',
    helpGroup: {
      id: 'replay-undo',
      kbdLabel: 'R / Z',
      helpDesc: '回放上一杆 / 练习模式撤销',
    },
  },
  {
    id: 'escape',
    codes: ['Escape'],
    contexts: ALL_CONTEXTS,
    kbdLabel: 'Esc',
    helpDesc: '取消出杆 / 擦粉 / 选向，或打开暂停菜单',
    section: 'utility',
    tooltip: '暂停与设置 (Esc)',
    spectatorHelp: {
      kbdLabel: 'Esc',
      helpDesc: '打开暂停菜单与复制观战链接',
    },
  },
] as const satisfies readonly KeybindingEntry[];

export type KeybindingId = (typeof KEYBINDINGS)[number]['id'];

const KEYBINDING_BY_ID: ReadonlyMap<KeybindingId, KeybindingEntry> = new Map(
  KEYBINDINGS.map((entry) => [entry.id, entry]),
);

export function getKeybinding(id: KeybindingId): KeybindingEntry {
  const entry = KEYBINDING_BY_ID.get(id);
  if (!entry) throw new Error(`Unknown keybinding id: ${id}`);
  return entry;
}

export function getKeybindingTooltip(id: KeybindingId): string {
  const entry = getKeybinding(id);
  return entry.tooltip ?? `${entry.helpDesc} (${entry.kbdLabel})`;
}

export interface KeybindingCollision {
  readonly context: InputContextKind;
  readonly code: string;
  readonly firstId: string;
  readonly secondId: string;
}

export function findKeybindingCollisions(
  entries: readonly KeybindingEntry[],
): KeybindingCollision[] {
  const seen = new Map<string, string>();
  const collisions: KeybindingCollision[] = [];
  for (const entry of entries) {
    for (const context of entry.contexts) {
      for (const code of entry.codes) {
        const key = `${context}::${code}`;
        const existing = seen.get(key);
        if (existing !== undefined) {
          collisions.push({
            context,
            code,
            firstId: existing,
            secondId: entry.id,
          });
        } else {
          seen.set(key, entry.id);
        }
      }
    }
  }
  return collisions;
}

export function getHelpKeybindingRows(role: 'player' | 'spectator'): KeybindingHelpRow[] {
  const entries: readonly KeybindingEntry[] = KEYBINDINGS;
  if (role === 'spectator') {
    const rows: KeybindingHelpRow[] = [];
    for (const entry of entries) {
      if (!entry.spectatorHelp) continue;
      rows.push({
        kbdLabel: entry.spectatorHelp.kbdLabel,
        helpDesc: entry.spectatorHelp.helpDesc,
        section: entry.section,
      });
    }
    return rows;
  }

  const rows: KeybindingHelpRow[] = [];
  const emittedGroups = new Set<string>();
  for (const entry of entries) {
    if (entry.helpGroup) {
      if (emittedGroups.has(entry.helpGroup.id)) continue;
      emittedGroups.add(entry.helpGroup.id);
      rows.push({
        kbdLabel: entry.helpGroup.kbdLabel,
        helpDesc: entry.helpGroup.helpDesc,
        section: entry.section,
      });
      continue;
    }
    rows.push({
      kbdLabel: entry.kbdLabel,
      helpDesc: entry.helpDesc,
      section: entry.section,
    });
  }
  return rows;
}
