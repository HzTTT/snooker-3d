import { getCigaretteBrand } from '../../../shared/cigarettes.ts';
import type { CigaretteBrandId } from '../../../shared/cigarettes.ts';
import { getBreakCue, getChalkBrand, getClothStyle, getCueTip, getRestStyle } from '../../../shared/equipment.ts';
import type {
  BreakCueId,
  ChalkBrandId,
  ClothStyleId,
  CueTipId,
  RestStyleId,
  TableTierId,
} from '../../../shared/equipment.ts';
import { EXAM_GRADE_RANK, EXAM_IDS } from '../../../shared/modes.ts';
import type { ExamGrade } from '../../../shared/modes.ts';
import {
  CHALK_REFILL_COST,
  CUE_STYLES,
  DEFAULT_LOADOUT,
  FREE_CLUB_STIPEND_FLOOR,
  HAND_ACCESSORIES,
  SHOP_PRICES,
  TIP_RESHAPE_COST,
  getCueStyle,
  getHandAccessory,
  isAccessoryUnlocked,
  isCueUnlocked,
  sanitizeLoadout,
} from '../../../shared/progression.ts';
import type {
  CueStyleId,
  HandGestureId,
  NewlyUnlocked,
  UnlockSnapshot,
  UserProfile,
} from '../../../shared/progression.ts';
import type { GameVariant } from '../../../shared/variants.ts';
import type { SoundEngine } from '../../audio/sound.ts';
import type { Engine } from '../../render/engine.ts';
import type { Stage, TrophyRoomState } from '../../render/stage.ts';
import type { Hud } from '../../ui/hud.ts';
import { formatLockedHint, formatUnlockNotices } from '../account.ts';
import type { AccountManager } from '../account.ts';
import type { BridgeAccessoryId } from '../../../shared/bridge.ts';
import type { DisruptionController } from '../disruptionController.ts';
import type { GameSession } from '../session.ts';
import { DEFAULT_SETTINGS } from '../types.ts';
import type { PlayPhase, Settings } from '../types.ts';
import { saveSettings } from './settings.ts';

export interface LoadoutHost {
  readonly account: AccountManager;
  readonly sound: SoundEngine;
  readonly hud: Hud;
  readonly stage: Stage;
  readonly engine: Engine;
  readonly disruption: DisruptionController;

  getSettings(): Settings;
  setSettings(next: Settings): void;
  getVariant(): GameVariant;
  getActiveTableTier(): TableTierId;
  getPhase(): PlayPhase;
  getSeat(): number | null;
  getSession(): GameSession | null;
  myTipHealth(): number;
  syncHud(): void;
}

function buildTrophyRoomState(user: UserProfile | null, unlocks: UnlockSnapshot): TrophyRoomState {
  const unlockedCues = unlocks.cues.filter((c) => c.unlocked).map((c) => c.id);
  let passedExams = 0;
  let bestExamGrade: ExamGrade = 'none';
  if (user) {
    for (const id of EXAM_IDS) {
      const rec = user.economy.examBest[id];
      if (rec && EXAM_GRADE_RANK[rec.bestGrade] >= EXAM_GRADE_RANK.bronze) {
        passedExams += 1;
        if (EXAM_GRADE_RANK[rec.bestGrade] > EXAM_GRADE_RANK[bestExamGrade]) {
          bestExamGrade = rec.bestGrade;
        }
      }
    }
  }
  return {
    unlockedCues,
    trophies: user ? user.economy.trophies : [],
    bestSnookerBreak: user?.stats.bestSnookerBreak ?? 0,
    centuries: user?.stats.centuries ?? 0,
    maximum147s: user?.stats.maximum147s ?? 0,
    bigGolds: user?.stats.bigGolds ?? 0,
    passedExams,
    bestExamGrade,
    orderOfMerit: user?.economy.orderOfMerit ?? 0,
    username: user?.username ?? 'CLUB HOUSE',
  };
}

export class LoadoutController {
  private readonly host: LoadoutHost;

  constructor(host: LoadoutHost) {
    this.host = host;
  }

  buildTrophyRoomState(): TrophyRoomState {
    return buildTrophyRoomState(this.host.account.getUser(), this.host.account.getUnlocks());
  }

  handleAccountChange(): void {
    const user = this.host.account.getUser();
    const nextLoadout = user ? sanitizeLoadout(user) : DEFAULT_LOADOUT;
    const settings = this.host.getSettings();
    const changed =
      settings.cueStyle !== nextLoadout.cueStyle ||
      settings.breakCue !== nextLoadout.breakCue ||
      settings.tipId !== nextLoadout.tipId ||
      settings.chalkId !== nextLoadout.chalkId ||
      settings.restStyle !== nextLoadout.restStyle ||
      settings.clothStyle !== nextLoadout.clothStyle ||
      settings.handGesture !== nextLoadout.handGesture ||
      settings.bridgeAccessory !== nextLoadout.bridgeAccessory ||
      settings.cigaretteId !== (nextLoadout.cigaretteId ?? DEFAULT_SETTINGS.cigaretteId);
    if (changed) {
      const updated: Settings = {
        ...settings,
        cueStyle: nextLoadout.cueStyle,
        breakCue: nextLoadout.breakCue,
        tipId: nextLoadout.tipId,
        chalkId: nextLoadout.chalkId,
        restStyle: nextLoadout.restStyle,
        clothStyle: nextLoadout.clothStyle,
        handGesture: nextLoadout.handGesture,
        bridgeAccessory: nextLoadout.bridgeAccessory,
        cigaretteId: nextLoadout.cigaretteId ?? DEFAULT_SETTINGS.cigaretteId,
      };
      this.host.setSettings(updated);
      saveSettings(updated);
    }
    const latest = this.host.getSettings();
    const seat = this.host.getSeat();
    const session = this.host.getSession();
    if (seat !== null) {
      session?.setSeatMaintenance?.(seat, this.host.account.getCueMaintenance());
      this.host.disruption.onLoadoutCigaretteChanged(seat, latest.cigaretteId, this.host.stage, seat);
    }
    this.applyLoadoutToStage();
    session?.sendLoadout?.(latest.cueStyle, latest.cigaretteId);
    this.host.syncHud();
  }

  handleAccountUnlocks(newly: NewlyUnlocked): void {
    const notices = formatUnlockNotices(newly);
    if (notices.length === 0) return;
    this.host.sound.playApplause('polite');
    for (const notice of notices) {
      this.host.hud.showUnlockNotice(notice);
    }
  }

  applyLoadoutToStage(): void {
    const settings = this.host.getSettings();
    this.host.stage.setCueStyle(settings.cueStyle);
    this.host.stage.setChalkBrand(settings.chalkId);
    this.host.stage.setRestStyle(settings.restStyle);
    this.host.stage.setTableConfig(this.host.getVariant(), this.host.getActiveTableTier(), settings.clothStyle);
    const phase = this.host.getPhase();
    if (phase.kind !== 'stroke' || phase.seat === this.host.getSeat()) {
      this.host.stage.setHandGesture(settings.handGesture);
      this.host.stage.bridgeHand.setAccessory(settings.bridgeAccessory);
    }
    this.host.stage.syncTrophyRoom(this.buildTrophyRoomState());
    this.host.engine.markShadowsDirty();
  }

  selectCueStyle(id: CueStyleId): void {
    if (!this.host.account.isLoggedIn()) return;
    const unlocks = this.host.account.getUnlocks();
    const status = unlocks.cues.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.host.hud.showToast(status ? formatLockedHint(status) : '该球杆尚未解锁', 2600);
      return;
    }
    this.host.sound.playUiTick();
    const next = { ...this.host.getSettings(), cueStyle: id };
    this.host.setSettings(next);
    saveSettings(next);
    this.host.stage.setCueStyle(id);
    this.host.getSession()?.sendLoadout?.(id);
    this.host.engine.markShadowsDirty();
    this.host.syncHud();
    void this.host.account.updateLoadout({ cueStyle: id });
  }

  selectBreakCue(id: BreakCueId): void {
    const unlocks = this.host.account.getUnlocks();
    const status = unlocks.breakCues.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.host.hud.showToast(status ? formatLockedHint(status) : '该冲球杆尚未解锁', 2600);
      return;
    }
    this.host.sound.playUiTick();
    const next = { ...this.host.getSettings(), breakCue: id };
    this.host.setSettings(next);
    saveSettings(next);
    this.host.syncHud();
    if (this.host.account.isLoggedIn()) {
      void this.host.account.updateLoadout({ breakCue: id });
    }
    this.host.hud.showToast(`冲球杆: ${getBreakCue(id).label}`, 1400);
  }

  selectCueTip(id: CueTipId): void {
    const unlocks = this.host.account.getUnlocks();
    const status = unlocks.tips.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.host.hud.showToast(status ? formatLockedHint(status) : '该皮头尚未解锁', 2600);
      return;
    }
    this.host.sound.playUiTick();
    const next = { ...this.host.getSettings(), tipId: id };
    this.host.setSettings(next);
    saveSettings(next);
    this.host.syncHud();
    if (this.host.account.isLoggedIn()) {
      void this.host.account.updateLoadout({ tipId: id });
    }
    this.host.hud.showToast(`球杆皮头: ${getCueTip(id).label}`, 1400);
  }

  selectChalkBrand(id: ChalkBrandId): void {
    const unlocks = this.host.account.getUnlocks();
    const status = unlocks.chalks.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.host.hud.showToast(status ? formatLockedHint(status) : '该巧克品牌尚未解锁', 2600);
      return;
    }
    this.host.sound.playUiTick();
    const next = { ...this.host.getSettings(), chalkId: id };
    this.host.setSettings(next);
    saveSettings(next);
    this.host.stage.setChalkBrand(id);
    this.host.engine.markShadowsDirty();
    this.host.syncHud();
    if (this.host.account.isLoggedIn()) {
      void this.host.account.updateLoadout({ chalkId: id });
    }
    this.host.hud.showToast(`巧克品牌: ${getChalkBrand(id).label}`, 1400);
  }

  selectRestStyle(id: RestStyleId): void {
    const unlocks = this.host.account.getUnlocks();
    const status = unlocks.rests.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.host.hud.showToast(status ? formatLockedHint(status) : '该架杆器尚未解锁', 2600);
      return;
    }
    this.host.sound.playUiTick();
    const next = { ...this.host.getSettings(), restStyle: id };
    this.host.setSettings(next);
    saveSettings(next);
    this.host.stage.setRestStyle(id);
    this.host.engine.markShadowsDirty();
    this.host.syncHud();
    if (this.host.account.isLoggedIn()) {
      void this.host.account.updateLoadout({ restStyle: id });
    }
    this.host.hud.showToast(`架杆器: ${getRestStyle(id).label}`, 1400);
  }

  selectClothStyle(id: ClothStyleId): void {
    const unlocks = this.host.account.getUnlocks();
    const status = unlocks.cloths.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.host.hud.showToast(status ? formatLockedHint(status) : '该台呢主题尚未解锁', 2600);
      return;
    }
    this.host.sound.playUiTick();
    const next = { ...this.host.getSettings(), clothStyle: id };
    this.host.setSettings(next);
    saveSettings(next);
    this.host.stage.setTableConfig(this.host.getVariant(), this.host.getActiveTableTier(), id);
    this.host.engine.markShadowsDirty();
    this.host.syncHud();
    if (this.host.account.isLoggedIn()) {
      void this.host.account.updateLoadout({ clothStyle: id });
    }
    this.host.hud.showToast(`台呢主题: ${getClothStyle(id).label}`, 1400);
  }

  selectHandGesture(id: HandGestureId): void {
    if (!this.host.account.isLoggedIn()) return;
    const unlocks = this.host.account.getUnlocks();
    const status = unlocks.gestures.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.host.hud.showToast(status ? formatLockedHint(status) : '该架杆手势尚未解锁', 2600);
      return;
    }
    this.host.sound.playUiTick();
    const next = { ...this.host.getSettings(), handGesture: id };
    this.host.setSettings(next);
    saveSettings(next);
    const phase = this.host.getPhase();
    if (phase.kind !== 'stroke' || phase.seat === this.host.getSeat()) {
      this.host.stage.setHandGesture(id);
      this.host.engine.markShadowsDirty();
    }
    this.host.syncHud();
    void this.host.account.updateLoadout({ handGesture: id });
  }

  selectBridgeAccessory(id: BridgeAccessoryId): void {
    if (!this.host.account.isLoggedIn()) return;
    const unlocks = this.host.account.getUnlocks();
    const status = unlocks.accessories.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.host.hud.showToast(status ? formatLockedHint(status) : '该手架装饰尚未解锁', 2600);
      return;
    }
    this.host.sound.playUiTick();
    const next = { ...this.host.getSettings(), bridgeAccessory: id };
    this.host.setSettings(next);
    saveSettings(next);
    const phase = this.host.getPhase();
    if (phase.kind !== 'stroke' || phase.seat === this.host.getSeat()) {
      this.host.stage.bridgeHand.setAccessory(id);
      this.host.engine.markShadowsDirty();
    }
    this.host.syncHud();
    void this.host.account.updateLoadout({ bridgeAccessory: id });
  }

  selectCigarette(id: CigaretteBrandId): void {
    if (!this.host.account.isLoggedIn()) return;
    const unlocks = this.host.account.getUnlocks();
    const status = unlocks.cigarettes.find((item) => item.id === id);
    if (!status?.unlocked) {
      this.host.hud.showToast(status ? formatLockedHint(status) : '该香烟藏品尚未解锁', 2600);
      return;
    }
    this.host.sound.playUiTick();
    const next = { ...this.host.getSettings(), cigaretteId: id };
    this.host.setSettings(next);
    saveSettings(next);
    const seat = this.host.getSeat();
    if (seat !== null) {
      this.host.disruption.onLoadoutCigaretteChanged(seat, id, this.host.stage, seat);
    }
    this.host.getSession()?.sendLoadout?.(undefined, id);
    this.host.syncHud();
    void this.host.account.updateLoadout({ cigaretteId: id });
    const brand = getCigaretteBrand(id);
    this.host.hud.showToast(`已装备香烟: ${brand.label} (${brand.puffsPerFrame}口)`, 1600);
  }

  async buyShopItem(itemKey: string): Promise<void> {
    const user = this.host.account.getUser();
    if (!user) {
      this.host.hud.showToast('请先登录账号再使用筹码购买装备', 2400);
      return;
    }
    const price = SHOP_PRICES[itemKey];
    if (price === undefined) return;
    if (user.economy.ownedItems.includes(itemKey)) {
      this.host.hud.showToast('你已拥有该装备', 1800);
      return;
    }
    if (user.economy.chips < price) {
      this.host.hud.showToast(
        `筹码不足（需 ${price}，当前 ${user.economy.chips}），完成考级/幽灵赛/对战可赚取筹码`,
        2800,
      );
      return;
    }
    const res = await this.host.account.buyShopItem(itemKey, this.host.getVariant());
    if (res && !res.duplicate) {
      this.host.sound.playUiTick();
      this.host.hud.showToast(`购买成功！已花费 ${price} 筹码解锁装备`, 2200);
      this.host.syncHud();
    } else if (!res) {
      this.host.hud.showToast('购买未通过服务端校验，请检查余额后重试', 2400);
      this.host.syncHud();
    }
  }

  async claimClubStipend(): Promise<void> {
    const user = this.host.account.getUser();
    if (!user) {
      this.host.hud.showToast('请先登录账号', 2000);
      return;
    }
    if (user.economy.chips >= FREE_CLUB_STIPEND_FLOOR) {
      this.host.hud.showToast(`当前筹码充足（高于 ${FREE_CLUB_STIPEND_FLOOR} 时无需补贴）`, 2200);
      return;
    }
    const res = await this.host.account.claimClubStipend(this.host.getVariant());
    if (res) {
      this.host.sound.playUiTick();
      this.host.hud.showToast(`已领取免费补贴，筹码补足至 ${FREE_CLUB_STIPEND_FLOOR}`, 2200);
      this.host.syncHud();
    }
  }

  async refillChalk(): Promise<void> {
    const user = this.host.account.getUser();
    if (!user) {
      this.host.hud.showToast('请先登录账号', 2000);
      return;
    }
    if (user.economy.chips < CHALK_REFILL_COST) {
      this.host.hud.showToast(`筹码不足（补充巧粉需要 ${CHALK_REFILL_COST} 筹码）`, 2200);
      return;
    }
    const res = await this.host.account.refillChalk(this.host.getVariant());
    if (res) {
      const seat = this.host.getSeat();
      if (seat !== null) {
        this.host.getSession()?.setSeatMaintenance?.(seat, this.host.account.getCueMaintenance());
      }
      this.host.stage.cue.setTipHealth(this.host.myTipHealth());
      this.host.sound.playUiTick();
      this.host.hud.showToast('巧克已补充至 100%', 1800);
      this.host.syncHud();
    } else {
      this.host.hud.showToast(`补充巧粉失败（需 ${CHALK_REFILL_COST} 筹码）`, 2200);
      this.host.syncHud();
    }
  }

  async reshapeTip(): Promise<void> {
    const user = this.host.account.getUser();
    if (!user) {
      this.host.hud.showToast('请先登录账号', 2000);
      return;
    }
    if (user.economy.chips < TIP_RESHAPE_COST) {
      this.host.hud.showToast(`筹码不足（修整皮头需要 ${TIP_RESHAPE_COST} 筹码）`, 2200);
      return;
    }
    const res = await this.host.account.reshapeTip(this.host.getVariant());
    if (res) {
      const seat = this.host.getSeat();
      if (seat !== null) {
        this.host.getSession()?.setSeatMaintenance?.(seat, this.host.account.getCueMaintenance());
      }
      this.host.stage.cue.setTipHealth(this.host.myTipHealth());
      this.host.sound.playUiTick();
      this.host.hud.showToast('皮头已修整至 100%', 1800);
      this.host.syncHud();
    } else {
      this.host.hud.showToast(`修整皮头失败（需 ${TIP_RESHAPE_COST} 筹码）`, 2200);
      this.host.syncHud();
    }
  }

  cycleCueStyle(): void {
    if (!this.host.account.isLoggedIn()) return;
    const unlocks = this.host.account.getUnlocks();
    const unlocked = CUE_STYLES.filter((item) => isCueUnlocked(unlocks, item.id));
    if (unlocked.length <= 1) {
      this.host.hud.showToast('当前仅解锁经典白蜡杆，进袋或获胜可解锁更多球杆', 2200);
      return;
    }
    const settings = this.host.getSettings();
    const idx = unlocked.findIndex((item) => item.id === settings.cueStyle);
    const next = unlocked[(idx + 1) % unlocked.length];
    this.selectCueStyle(next.id);
    this.host.hud.showToast(`球杆外观: ${getCueStyle(next.id).label}`, 1400);
  }

  cycleBridgeAccessory(): void {
    if (!this.host.account.isLoggedIn()) return;
    const unlocks = this.host.account.getUnlocks();
    const unlocked = HAND_ACCESSORIES.filter((item) => isAccessoryUnlocked(unlocks, item.id));
    if (unlocked.length <= 1) {
      this.host.hud.showToast('当前仅解锁经典原手，完成对局或成就可解锁更多手架', 2200);
      return;
    }
    const settings = this.host.getSettings();
    const idx = unlocked.findIndex((item) => item.id === settings.bridgeAccessory);
    const next = unlocked[(idx + 1) % unlocked.length];
    this.selectBridgeAccessory(next.id);
    this.host.hud.showToast(`手架装饰: ${getHandAccessory(next.id).label}`, 1400);
  }
}
