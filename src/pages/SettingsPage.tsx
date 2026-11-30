
import {
  useState,
  useEffect,
  useCallback,
  useRef,
  lazy,
  Suspense } from 'react';
import { lsGet, lsSet, lsGetJSON, lsSetJSON } from '@/lib/storage';
import {
  Settings,
  Key,
  Moon,
  Sun,
  Trash2,
  RefreshCw,
  Eye,
  EyeOff,
  Shield,
  Info,
  Monitor,
  Pencil,
  ExternalLink,
  Loader2,
  Palette,
  ArrowUpCircle,
  ArrowUp,
  ArrowDown,
  Bot,
  Check,
  CheckCircle2,
  BarChart3,
  ChevronDown,
  ChevronRight,
  DollarSign,
  TrendingUp,
  Activity,
  Users,
  Calendar,
  Zap,
  CheckSquare, MinusSquare,
  Square,
  Lock,
  LayoutDashboard,
  Globe,
  Bell,
  ChevronUp,
  Bug,
  ScrollText,
  Copy,
  Download
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { useAuth } from '@/contexts/AuthContext';
import { useRateLimitStore } from '@/stores/rateLimitStore';
import {
  useTheme,
  type ThemeMode,
  parseColor,
  rgbToHex,
  rgbToHsl,
  hslToRgb,
  DEFAULT_ACCENT,
} from '@/contexts/ThemeContext';
import { MONET_PALETTES, toAccentConfig, isPaletteActive } from '@/lib/monetPalettes';
import { SOLID_PALETTES, toSolidConfig, isSolidActive } from '@/lib/solidPalettes';
import {
  FEATURE_FLAGS,
  getFeatureFlag,
  setFeatureFlag,
  getCompileBoardMode,
  setCompileBoardMode,
  getCompileBoardSmartCount,
  setCompileBoardSmartCount,
  getCompileBoardCustomRepos,
  setCompileBoardCustomRepos,
  getCompileBoardCustomWorkflows,
  setCompileBoardCustomWorkflows,
  type MonitoredWorkflow,
  type CompileBoardMode,
  getDashboardCardOrder,
  setDashboardCardOrder,
  type DashboardCardId,
  getDashboardRepoLimit,
  setDashboardFeedLimit,
  getDashboardFeedLimit,
  setDashboardRepoLimit,
  getDashboardActivityLimit,
  setDashboardActivityLimit
, getColorPaletteCollapsed, setColorPaletteCollapsed ,
  getNotificationCollapsed, setNotificationCollapsed,
  getFeaturesCollapsed, setFeaturesCollapsed,
  getMiscCollapsed, setMiscCollapsed,
  getDebugUnlocked, setDebugUnlocked
} from '@/lib/preferences';
import {
  logDebug, debugEnabled as isDebugEnabled, getDebugLogs, clearDebugLogs, formatDebugLogs, debugLogFileName,
} from '@/lib/debugLog';
import { triggerBlobDownload } from '@/lib/blobDownload';
import { updateUserProfile } from '@/services/github';
import type { GitHubRepo, GitHubWorkflow } from '@/types/types';
import { getUserRepos, getWorkflows } from '@/services/github';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { fetchVisitStats, type DailyStats, type VisitSummary } from '@/lib/visitStats';
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  Bar,
  BarChart,
} from 'recharts';
import { useTranslation } from 'react-i18next';

import { AI_ENABLED } from '@/config/features';

const AiSettingsSection = AI_ENABLED
  ? lazy(() => import('@/components/ai/AiSettingsSection'))
  : null;

const themeOptions: { value: ThemeMode; label: string; Icon: React.ComponentType<{ className?: string }> }[] = [
  { value: 'light', label: '浅色', Icon: Sun },
  { value: 'dark', label: '深色', Icon: Moon },
  { value: 'system', label: '跟随系统', Icon: Monitor },
];

interface SectionGroupProps {
  id: string;
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  collapsed: boolean;
  onToggle: (id: string) => void;
  danger?: boolean;
  onLongPress?: () => void;
}

function SectionGroup({ id, title, icon, children, collapsed, onToggle, danger, onLongPress }: SectionGroupProps) {
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const startLongPress = () => {
    if (!onLongPress) return;
    longPressTimer.current = setTimeout(() => onLongPress(), 600);
  };
  const cancelLongPress = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  return (
    <div className={cn(
      'border rounded-xl overflow-hidden',
      danger ? 'border-destructive/30' : 'border-border'
    )}>
      <button
        type="button"
        onClick={() => onToggle(id)}
        onTouchStart={startLongPress}
        onTouchEnd={cancelLongPress}
        onTouchCancel={cancelLongPress}
        onTouchMove={cancelLongPress}
        className={cn(
          'w-full flex items-center justify-between px-5 py-4 transition-colors',
          'bg-card hover:bg-secondary/50',
          danger ? 'text-destructive' : 'text-foreground'
        )}
      >
        <div className="flex items-center gap-2.5">
          <span className={cn('shrink-0', danger ? 'text-destructive' : 'text-primary')}>
            {icon}
          </span>
          <span className="text-sm font-semibold">{title}</span>
        </div>
        <ChevronRight
          className={cn(
            'w-4 h-4 shrink-0 transition-transform duration-200',
            danger ? 'text-destructive/60' : 'text-muted-foreground',
            !collapsed && 'rotate-90'
          )}
        />
      </button>

      {!collapsed && (
        <div className="bg-card border-t border-border/60 px-5 py-4 space-y-4">
          {children}
        </div>
      )}
    </div>
  );
}

interface EditProfileDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

function EditProfileDialog({ open, onOpenChange }: EditProfileDialogProps) {
  const { user, updateUser } = useAuth();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: user?.name || '',
    bio: user?.bio || '',
    company: user?.company || '',
    location: user?.location || '',
    blog: user?.blog || '',
    twitter_username: user?.twitter_username || '',
    email: user?.email || '',
  });

  const handleChange = (field: keyof typeof form) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => setForm((prev) => ({ ...prev, [field]: e.target.value }));

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload: Record<string, string> = {};
      (Object.keys(form) as (keyof typeof form)[]).forEach((k) => {
        payload[k] = form[k].trim();
      });
      const updated = await updateUserProfile(payload);
      updateUser(updated);
      toast.success('资料已更新');
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新失败');
    } finally {
      setSaving(false);
    }
  };

  const fields: { key: keyof typeof form; label: string; placeholder: string; multiline?: boolean }[] = [
    { key: 'name', label: '显示名称', placeholder: '你的名字' },
    { key: 'bio', label: '个人简介', placeholder: '介绍一下自己', multiline: true },
    { key: 'company', label: '公司/组织', placeholder: '@company' },
    { key: 'location', label: '所在地区', placeholder: '城市, 国家' },
    { key: 'blog', label: '个人网站', placeholder: 'https://example.com' },
    { key: 'twitter_username', label: 'X (Twitter)', placeholder: 'username' },
    { key: 'email', label: '公开邮箱', placeholder: 'you@example.com', },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg bg-card border-border max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-foreground">编辑个人资料</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {fields.map(({ key, label, placeholder, multiline }) => (
            <div key={key} className="space-y-1.5">
              <Label className="text-sm font-normal text-foreground">{label}</Label>
              {multiline ? (
                <Textarea
                  value={form[key]}
                  onChange={handleChange(key)}
                  placeholder={placeholder}
                  className="bg-secondary border-border text-foreground placeholder:text-muted-foreground resize-none"
                  rows={3}
                />
              ) : (
                <Input
                  type={key === 'email' ? 'email' : 'text'}
                  value={form[key]}
                  onChange={handleChange(key)}
                  placeholder={placeholder}
                  className="bg-secondary border-border text-foreground placeholder:text-muted-foreground"
                />
              )}
            </div>
          ))}
          <div className="flex gap-3 pt-2">
            <Button
              variant="outline"
              className="flex-1 border-border hover:bg-secondary"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              取消
            </Button>
            <Button
              className="flex-1 bg-primary text-primary-foreground hover:bg-primary/90"
              onClick={handleSave}
              disabled={saving}
            >
              {saving ? '保存中…' : '保存'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const COLLAPSE_KEY = 'settings_collapse';

function loadCollapsed(): Record<string, boolean> {
  return lsGetJSON<Record<string, boolean>>(COLLAPSE_KEY, {});
}

function saveCollapsed(data: Record<string, boolean>) {
  lsSetJSON(COLLAPSE_KEY, data);
}

function highlightMatch(text: string, query: string) {
  if (!query) return text;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-yellow-400/40 text-foreground rounded-[2px]">
        {text.slice(idx, idx + query.length)}
      </mark>
      {text.slice(idx + query.length)}
    </>
  );
}

export default function SettingsPage() {

  const [keepAliveEnabled, setKeepAliveEnabled] = useState(false);

  // 读取原生电池优化忽略状态并回填开关；桥接不存在时不改动当前开关
  const refreshKeepAlive = useCallback(() => {
    const battery = (window as any).AndroidBattery;
    if (!battery) return;
    try {
      setKeepAliveEnabled(Boolean(battery.isIgnoringBatteryOptimizations()));
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    refreshKeepAlive();
    // 从系统授权页 / 电池优化设置页返回 WebView 时重新校正开关状态
    const onVisible = () => { if (document.visibilityState === 'visible') refreshKeepAlive(); };
    window.addEventListener('focus', refreshKeepAlive);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', refreshKeepAlive);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshKeepAlive]);

  const handleKeepAlive = (enable: boolean) => {
    const battery = typeof window !== 'undefined' ? (window as any).AndroidBattery : undefined;
    if (!battery) {
      toast.error("当前环境不支持原生电池优化调用");
      setKeepAliveEnabled(false);
      return;
    }
    // 乐观置位：拉起的是系统异步授权/设置页，受控开关先跟随点击，避免被弹回；
    // 最终状态由回前台重查与兜底定时器校正。
    setKeepAliveEnabled(enable);
    try {
      if (enable) {
        battery.requestIgnoreBatteryOptimizations();
      } else {
        battery.openBatteryOptimizationSettings();
      }
      setTimeout(() => refreshKeepAlive(), 1500);
    } catch (e) {
      console.error("拉起授权失败:", e);
      toast.error("拉起授权失败: " + String(e));
      refreshKeepAlive();
    }
  };  const { t, i18n } = useTranslation();
  const { user, login, token } = useAuth();
  const rateLimit = useRateLimitStore((s) => s.rate);
  const refreshRateLimit = useRateLimitStore((s) => s.refresh);
  const rateRefreshing = useRateLimitStore((s) => s.refreshing);
  const { theme: currentTheme, setTheme, accent, derived, setAccent, resetAccent } = useTheme();
  // 强调色输入框草稿：允许用户输一半（如 "#16"）而不立即应用
  const [accentInput, setAccentInput] = useState(() => accent.color);
  const [accent2Input, setAccent2Input] = useState(() => accent.color2 ?? '');
  // 外部改色（重置 / 跨标签页同步）时回填输入框
  useEffect(() => {
    setAccentInput(accent.color);
    setAccent2Input(accent.color2 ?? '');
  }, [accent.color, accent.color2]);
  /** 由主色推导一个同色相的浅色，用作「切到渐变」时的第二色兜底 */
  const derivePartnerColor = useCallback((hex: string): string => {
    const rgb = parseColor(hex);
    if (!rgb) return hex;
    const hsl = rgbToHsl(rgb);
    // 提亮到 78% 左右，同时略降饱和，避免高饱和色发荧光
    const lightened = hslToRgb({
      h: hsl.h,
      s: Math.max(0, Math.min(100, hsl.s * 0.75)),
      l: 78,
    });
    return rgbToHex(lightened);
  }, []);

  /** 提交输入：主色非法则回退，第二色留空即单色 */
  const commitAccent = useCallback(() => {
    const mainRgb = parseColor(accentInput);
    const secondRgb = parseColor(accent2Input);
    if (!mainRgb) {
      setAccentInput(accent.color);
      setAccent2Input(accent.color2 ?? '');
      return;
    }
    const color = rgbToHex(mainRgb);
    if (!secondRgb) {
      setAccent({ color });
      setAccentInput(color);
      setAccent2Input('');
      return;
    }
    const color2 = rgbToHex(secondRgb);
    setAccent({ color, color2, angle: accent.angle ?? 135 });
    setAccentInput(color);
    setAccent2Input(color2);
  }, [accentInput, accent2Input, accent.color, accent.color2, accent.angle, setAccent]);

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => loadCollapsed());
  const [compileBoardEnabled, setCompileBoardEnabled] = useState(() => getFeatureFlag(FEATURE_FLAGS.compileBoard));
  const [dashboardStatsEnabled, setDashboardStatsEnabled] = useState(() => getFeatureFlag(FEATURE_FLAGS.dashboardStats));
  const [dashboardPinnedEnabled, setDashboardPinnedEnabled] = useState(() => getFeatureFlag(FEATURE_FLAGS.dashboardPinned));
  const [dashboardRecentReposEnabled, setDashboardRecentReposEnabled] = useState(() => getFeatureFlag(FEATURE_FLAGS.dashboardRecentRepos));
  const [dashboardFeedEnabled, setDashboardFeedEnabled] = useState(() => getFeatureFlag(FEATURE_FLAGS.dashboardFeed));
  const [dashboardRecentActivityEnabled, setDashboardRecentActivityEnabled] = useState(() => getFeatureFlag(FEATURE_FLAGS.dashboardRecentActivity));
  const [dashboardHeatmapEnabled, setDashboardHeatmapEnabled] = useState(() => getFeatureFlag(FEATURE_FLAGS.dashboardHeatmap));
  const [cardOrder, setCardOrder] = useState<DashboardCardId[]>(() => getDashboardCardOrder());
  const [isPaletteCollapsed, setIsPaletteCollapsed] = useState(() => getColorPaletteCollapsed());
  const [isNotificationCollapsed, setIsNotificationCollapsed] = useState(() => getNotificationCollapsed());
  const [isFeaturesCollapsed, setIsFeaturesCollapsed] = useState(() => getFeaturesCollapsed());
  const [isMiscCollapsed, setIsMiscCollapsed] = useState(() => getMiscCollapsed());
  const [repoLimit, setRepoLimit] = useState(() => getDashboardRepoLimit());
  const [feedLimit, setFeedLimit] = useState(() => getDashboardFeedLimit());
  const [activityLimit, setActivityLimit] = useState(() => getDashboardActivityLimit());
  const [fileTimeEnabled, setFileTimeEnabled] = useState(() => getFeatureFlag(FEATURE_FLAGS.fileTime));
  const [sortIncludeDirs, setSortIncludeDirs] = useState(() => getFeatureFlag(FEATURE_FLAGS.sortIncludeDirs, false));
  const [showFileSize, setShowFileSize] = useState(() => getFeatureFlag(FEATURE_FLAGS.showFileSize));
  const [debugUnlocked, setDebugUnlockedState] = useState(() => getDebugUnlocked());
  const [debugEnabled, setDebugEnabled] = useState(() => getFeatureFlag(FEATURE_FLAGS.debugMode, false));
  const [debugLogOpen, setDebugLogOpen] = useState(false);
  const [debugLogText, setDebugLogText] = useState('');

  const handleAboutLongPress = useCallback(() => {
    const nextUnlocked = !getDebugUnlocked();
    setDebugUnlocked(nextUnlocked);
    setDebugUnlockedState(nextUnlocked);
    if (nextUnlocked) {
      toast.success(t('调试模式已解锁'));
    } else {
      // 锁定调试面板：一并关闭调试开关与日志弹窗，隐藏调试相关条目
      setDebugEnabled(false);
      setFeatureFlag(FEATURE_FLAGS.debugMode, false);
      setDebugLogOpen(false);
      toast.success(t('调试模式已隐藏'));
    }
  }, [t]);

  type DebugBridge = {
    AndroidBridge?: {
      getDebugLogs?: () => string;
      clearDebugLogs?: () => void;
    };
  };

  const refreshDebugLog = useCallback(() => {
    const flag = isDebugEnabled();
    if (flag) {
      logDebug('info', 'panel', '调试面板已打开');
    }

    let bridgePresent = false;
    let getterPresent = false;
    let native: string | undefined;
    let nativeErr = '';
    try {
      const bridge = (window as unknown as DebugBridge).AndroidBridge;
      bridgePresent = !!bridge;
      getterPresent = typeof bridge?.getDebugLogs === 'function';
      if (getterPresent) {
        native = bridge!.getDebugLogs!();
      }
    } catch (e) {
      nativeErr = e instanceof Error ? e.message : String(e);
    }

    const webCount = getDebugLogs().length;
    const appVersion = import.meta.env.VITE_APP_VERSION || 'local';
    const diag = [
      `诊断: 版本=${appVersion} 调试开关=${flag ? '开' : '关'} 前端缓冲=${webCount} 原生桥接=${bridgePresent ? '已注入' : '缺失'} 日志接口=${getterPresent ? '存在' : '缺失'} 原生段长度=${native?.length ?? 0}${nativeErr ? ` 异常=${nativeErr}` : ''}`,
    ].join('\n');
    setDebugLogText(`${diag}\n\n${formatDebugLogs(native)}`);
  }, []);

  const handleCopyDebugLog = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(debugLogText);
      toast.success(t('已复制'));
    } catch {
      toast.error(t('复制失败'));
    }
  }, [debugLogText, t]);

  const handleDownloadDebugLog = useCallback(() => {
    triggerBlobDownload(
      new Blob([debugLogText], { type: 'text/plain;charset=utf-8' }),
      debugLogFileName()
    );
    toast.success(t('已下载到系统下载目录'));
  }, [debugLogText, t]);

  const handleClearDebugLog = useCallback(() => {
    clearDebugLogs();
    const bridge = (window as unknown as DebugBridge).AndroidBridge;
    bridge?.clearDebugLogs?.();
    refreshDebugLog();
    toast.success(t('日志已清空'));
  }, [refreshDebugLog, t]);

  const [boardMode, setBoardMode] = useState<CompileBoardMode>(() => getCompileBoardMode());
  const [boardSmartCount, setBoardSmartCount] = useState(() => getCompileBoardSmartCount());
  const [boardCustomRepos, setBoardCustomRepos] = useState<string[]>(() => getCompileBoardCustomRepos());

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerRepos, setPickerRepos] = useState<GitHubRepo[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerSelected, setPickerSelected] = useState<Set<string>>(new Set());
  const [boardCustomWorkflows, setBoardCustomWorkflows] = useState<MonitoredWorkflow[]>(() => getCompileBoardCustomWorkflows());
  const [pickerExpanded, setPickerExpanded] = useState<Set<string>>(new Set());
  const [pickerWorkflows, setPickerWorkflows] = useState<Map<string, GitHubWorkflow[]>>(new Map());
  const [pickerWorkflowsLoading, setPickerWorkflowsLoading] = useState<Set<string>>(new Set());
  const [pickerError, setPickerError] = useState<string | null>(null);

  const loadPickerRepos = async () => {
    setPickerLoading(true);
    setPickerError(null);
    try {
      // 复用统一请求层（与智能模式同源认证 / 重试 / 错误处理）；不带 fresh，命中 30s 缓存可秒开
      const res = await getUserRepos({ sort: 'pushed', per_page: 100, type: 'owner' });
      const repoList = res.data || [];
      setPickerRepos(repoList);

      if (boardCustomWorkflows.length > 0) {
        const selectedRepoFullNames = Array.from(new Set(boardCustomWorkflows.map(w => w.repoFullName)));
        const toPreload = selectedRepoFullNames.filter(fn => repoList.some((r: any) => r.full_name === fn));
        toPreload.forEach(fn => {
          if (!pickerWorkflows.has(fn)) {
            loadRepoWorkflows(fn);
          }
        });
      }
    } catch (e: any) {
      // 失败保留已有列表；无列表时在弹窗内展示错误与重试，不再纯白
      setPickerError(e?.message || '加载仓库失败');
    } finally {
      setPickerLoading(false);
    }
  };

  const openRepoPicker = () => {
    setPickerQuery('');
    setPickerExpanded(new Set());
    setPickerSelected(new Set(boardCustomWorkflows.map((w) => `${w.repoFullName}#${w.workflowId}`)));
    setPickerOpen(true);
    // 已有列表先保留展示并后台静默刷新；仅首次无列表时进入加载骨架态，避免二次打开先白屏
    void loadPickerRepos();
  };

  const loadRepoWorkflows = async (repoFullName: string) => {
    if (pickerWorkflows.has(repoFullName)) return;
    setPickerWorkflowsLoading((prev) => new Set(prev).add(repoFullName));
    try {
      const [owner, name] = repoFullName.split('/');
      const res = await getWorkflows(owner, name);
      setPickerWorkflows((prev) => {
        const next = new Map(prev);
        next.set(repoFullName, res.workflows || []);
        return next;
      });
    } catch {
      toast.error(`${i18n.t('加载工作流失败')}：${repoFullName}`);
      setPickerWorkflows((prev) => {
        const next = new Map(prev);
        next.set(repoFullName, []);
        return next;
      });
    } finally {
      setPickerWorkflowsLoading((prev) => {
        const next = new Set(prev);
        next.delete(repoFullName);
        return next;
      });
    }
  };

  const toggleRepoExpand = async (repoFullName: string) => {
    setPickerExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(repoFullName)) next.delete(repoFullName);
      else next.add(repoFullName);
      return next;
    });
    await loadRepoWorkflows(repoFullName);
  };

  const togglePickerWorkflow = (repoFullName: string, workflowId: number) => {
    const key = `${repoFullName}#${workflowId}`;
    setPickerSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const togglePickerRepo = (repoFullName: string) => {
    const wfs = pickerWorkflows.get(repoFullName) || [];
    if (wfs.length === 0) return;
    const keys = wfs.map((w) => `${repoFullName}#${w.id}`);
    const allSelected = keys.every((k) => pickerSelected.has(k));
    setPickerSelected((prev) => {
      const next = new Set(prev);
      if (allSelected) keys.forEach((k) => next.delete(k));
      else keys.forEach((k) => next.add(k));
      return next;
    });
  };

  const saveRepoPicker = () => {
    const list: MonitoredWorkflow[] = [];

    const oldMap = new Map<string, MonitoredWorkflow>();
    for (const w of boardCustomWorkflows) {
      oldMap.set(`${w.repoFullName}#${w.workflowId}`, w);
    }

    for (const key of pickerSelected) {
      const idx = key.lastIndexOf('#');
      if (idx === -1) continue;
      const repoFullName = key.slice(0, idx);
      const workflowId = parseInt(key.slice(idx + 1), 10);
      const wfs = pickerWorkflows.get(repoFullName) || [];
      const wf = wfs.find((w) => w.id === workflowId);

      if (wf) {
        list.push({
          repoFullName,
          workflowId: wf.id,
          workflowName: wf.name,
          workflowPath: wf.path,
        });
      } else if (oldMap.has(key)) {

        list.push(oldMap.get(key)!);
      } else {
        const fallback = oldMap.get(key);
        if (fallback) list.push(fallback);
      }
    }
    setBoardCustomWorkflows(list);
    setCompileBoardCustomWorkflows(list);
    setPickerOpen(false);
  };

  const toggleSection = (id: string) => {
    setCollapsed(prev => {
      const next = { ...prev, [id]: !prev[id] };
      saveCollapsed(next);
      return next;
    });
  };

  const [showToken, setShowToken] = useState(false);
  const [notifyCompile, setNotifyCompile] = useState(() => {
    return lsGet('notify_compile_done') !== 'false';
  });
  const [notifPermission, setNotifPermission] = useState<boolean | null>(null);

  const [toastEnabled, setToastEnabled] = useState(() => {
    return lsGet('app_toast_enabled') !== 'false';
  });
const [notifyDownload, setNotifyDownload] = useState(() => {
    return lsGet('notify_artifact_download') !== 'false';
  });
  const [newToken, setNewToken] = useState('');
  const [showNewToken, setShowNewToken] = useState(false);
  const [updatingToken, setUpdatingToken] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const maskedToken = token
    ? `${token.substring(0, 6)}${'*'.repeat(20)}${token.substring(token.length - 4)}`
    : '';

  const handleUpdateToken = async () => {
    if (!newToken.trim()) { toast.error('请输入新令牌'); return; }
    setUpdatingToken(true);
    try {
      await login(newToken.trim());
      setNewToken('');
      toast.success('令牌已更新');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '令牌无效');
    } finally {
      setUpdatingToken(false);
    }
  };

  const [visitDays, setVisitDays] = useState<DailyStats[]>([]);
  const [visitSummary, setVisitSummary] = useState<VisitSummary>({ todayPv: 0, todayUv: 0, totalPv: 0, totalUv: 0, allTimePv: 0, allTimeUv: 0, activeDays: 0 });
  const [visitLoading, setVisitLoading] = useState(false);
  const [visitError, setVisitError] = useState<string | null>(null);

  const loadVisitStats = useCallback(async () => {
    setVisitLoading(true);
    setVisitError(null);
    try {
      const result = await fetchVisitStats(7);
      setVisitDays(result.trend);
      setVisitSummary(result.summary);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '获取访问统计失败，请重试';
      setVisitError(msg);
    } finally {
      setVisitLoading(false);
    }
  }, []);

  useEffect(() => {
    const bridge = (window as unknown as {
      AndroidBridge?: { checkNotificationPermission?: () => boolean };
    }).AndroidBridge;
    if (bridge?.checkNotificationPermission) {
      try { setNotifPermission(bridge.checkNotificationPermission()); } catch { /* ignore */ }
    }
  }, []);

  useEffect(() => { loadVisitStats(); }, [loadVisitStats]);

  const isAndroid = typeof window !== 'undefined' &&
    !!(window as unknown as { AndroidBridge?: unknown }).AndroidBridge;

  const [updateInfo, setUpdateInfo] = useState<{
    version: string;
    downloadUrl: string;
    releaseNotes: string;
  } | null>(null);

  type UpdateCheckState = 'idle' | 'checking' | 'latest' | 'error';
  const [checkState, setCheckState] = useState<UpdateCheckState>('idle');
  const [checkErrorMsg, setCheckErrorMsg] = useState('');
  const checkTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const ver = import.meta.env.VITE_APP_VERSION;
    if (ver) { lsSet('app_version', ver); }
  }, []);

  useEffect(() => {
    const onAvailable = (e: Event) => {
      const detail = (e as CustomEvent<{ version: string; downloadUrl: string; releaseNotes: string }>).detail;
      if (checkTimeoutRef.current) clearTimeout(checkTimeoutRef.current);
      if (detail?.version) { setUpdateInfo(detail); setCheckState('idle'); }
    };
    const onLatest = () => {
      if (checkTimeoutRef.current) clearTimeout(checkTimeoutRef.current);
      setCheckState('latest');
      checkTimeoutRef.current = setTimeout(() => setCheckState('idle'), 3000);
    };
    const onError = (e: Event) => {
      const msg = (e as CustomEvent<{ message: string }>).detail?.message || '网络异常，请稍后重试';
      if (checkTimeoutRef.current) clearTimeout(checkTimeoutRef.current);
      setCheckErrorMsg(msg);
      setCheckState('error');
      checkTimeoutRef.current = setTimeout(() => setCheckState('idle'), 5000);
    };
    window.addEventListener('appUpdateAvailable', onAvailable);
    window.addEventListener('appUpdateLatest', onLatest);
    window.addEventListener('appUpdateError', onError);
    return () => {
      window.removeEventListener('appUpdateAvailable', onAvailable);
      window.removeEventListener('appUpdateLatest', onLatest);
      window.removeEventListener('appUpdateError', onError);
      if (checkTimeoutRef.current) clearTimeout(checkTimeoutRef.current);
    };
  }, []);

  const handleCheckUpdate = useCallback(() => {
    const bridge = (window as unknown as { AndroidBridge?: { checkUpdate?: () => void } }).AndroidBridge;
    if (!bridge?.checkUpdate) return;
    setUpdateInfo(null);
    setCheckState('checking');
    setCheckErrorMsg('');
    bridge.checkUpdate();
    checkTimeoutRef.current = setTimeout(() => {
      setCheckState('error');
      setCheckErrorMsg('检查超时，请检查网络后重试');
    }, 15_000);
  }, []);

  const summaryCards = [
    { label: '今日访问', value: visitSummary.todayPv, icon: <Activity className="w-4 h-4" />, color: 'text-primary' },
    { label: '今日独立 IP', value: visitSummary.todayUv, icon: <Users className="w-4 h-4" />, color: 'text-primary' },
    { label: '近7天 PV', value: visitSummary.totalPv, icon: <TrendingUp className="w-4 h-4" />, color: 'text-primary' },
    { label: '近7天 UV', value: visitSummary.totalUv, icon: <Calendar className="w-4 h-4" />, color: 'text-primary' },
    { label: '历史总访问量', value: visitSummary.allTimePv, icon: <BarChart3 className="w-4 h-4" />, color: 'text-primary' },
    { label: '历史总独立 IP', value: visitSummary.allTimeUv, icon: <Users className="w-4 h-4" />, color: 'text-primary' },
  ];

  const changeLanguage = (lng: string) => {
    i18n.changeLanguage(lng);
    lsSet('app_language', lng);
  };

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-2xl mx-auto">
      <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
        <Settings className="w-5 h-5 text-primary" />
        {t('settings.title')}
      </h1>

      {user && (
        <div className="bg-card border border-border rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-foreground">{t('settings.accountInfo')}</h2>
            <Button
              variant="outline"
              size="sm"
              className="border-border hover:bg-secondary text-xs h-8 gap-1.5"
              onClick={() => setEditOpen(true)}
            >
              <Pencil className="w-3.5 h-3.5" />
              {t('settings.editProfile')}
            </Button>
          </div>
          <div className="flex items-center gap-4">
            <div className="relative shrink-0">
              <Avatar className="w-16 h-16 ring-2 ring-border">
                <AvatarImage src={user.avatar_url} alt={user?.login} loading="lazy" />
                <AvatarFallback className="bg-secondary text-lg font-bold">
                  {user?.login.substring(0, 2).toUpperCase()}
                </AvatarFallback>
              </Avatar>
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-foreground truncate max-w-[180px] text-base">
                  {user.name || user?.login}
                </span>
                <Badge variant="outline" className="border-primary/50 text-primary text-xs shrink-0">
                  {t('settings.verified')}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">@{user?.login}</p>
              {user.bio && (
                <p className="text-xs text-muted-foreground mt-1 text-pretty line-clamp-2">{user.bio}</p>
              )}
            </div>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-2 text-xs text-muted-foreground border-t border-border pt-4">
            {user.email && (
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground/60 w-14 shrink-0">{t('settings.email')}</span>
                <span className="truncate text-foreground/80">{user.email}</span>
              </div>
            )}
            {user.company && (
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground/60 w-14 shrink-0">{t('settings.company')}</span>
                <span className="truncate text-foreground/80">{user.company}</span>
              </div>
            )}
            {user.location && (
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground/60 w-14 shrink-0">{t('settings.location')}</span>
                <span className="truncate text-foreground/80">{user.location}</span>
              </div>
            )}
            {user.blog && (
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground/60 w-14 shrink-0">{t('settings.website')}</span>
                <a
                  href={user.blog.startsWith('http') ? user.blog : `https://${user.blog}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent hover:underline truncate flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  {user.blog}
                </a>
              </div>
            )}
            {user.twitter_username && (
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground/60 w-14 shrink-0">X</span>
                <span className="text-foreground/80">@{user.twitter_username}</span>
              </div>
            )}
            <div className="flex items-center gap-3 mt-1 pt-2 border-t border-border/60">
              <span>{user.public_repos} {t('settings.publicRepos')}</span>
              <span>·</span>
              <span>{user.followers} followers</span>
              <span>·</span>
              <span>following {user.following}</span>
            </div>
          </div>
          <div className="mt-3">
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="w-full border border-border text-muted-foreground hover:text-foreground hover:bg-secondary text-xs h-8 gap-1.5"
            >
              <a href={user.html_url} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="w-3.5 h-3.5" />
                {t('settings.viewGithub')}
              </a>
            </Button>
          </div>
        </div>
      )}

      <SectionGroup
        id="appearance"
        title={t('settings.preferences')}
        icon={<Settings className="w-4 h-4" />}
        collapsed={collapsed['appearance'] ?? true}
        onToggle={toggleSection}
      >
        <div>
          <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5 leading-none mb-3">
            <Globe className="w-3.5 h-3.5" />{t('settings.language')}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => changeLanguage('zh-CN')}
              className={cn(
                'flex flex-col items-center gap-1.5 py-2 px-3 rounded-lg border-2 transition-all',
                i18n.language === 'zh-CN'
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-secondary/50 text-muted-foreground hover:border-primary/40 hover:bg-secondary'
              )}
            >
              <span className="text-xs font-medium">{t('settings.langZh')}</span>
            </button>
            <button
              type="button"
              onClick={() => changeLanguage('en')}
              className={cn(
                'flex flex-col items-center gap-1.5 py-2 px-3 rounded-lg border-2 transition-all',
                i18n.language === 'en'
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-secondary/50 text-muted-foreground hover:border-primary/40 hover:bg-secondary'
              )}
            >
              <span className="text-xs font-medium">{t('settings.langEn')}</span>
            </button>
          </div>
        </div>

        <div className="border-t border-border/60 mt-4 mb-2" />

        <div>
          <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5 leading-none mb-3">
            <Sun className="w-3.5 h-3.5" />{t('settings.theme')}
          </p>
          <div className="grid grid-cols-3 gap-3">
            {[
              { value: 'light', label: t('settings.themeLight'), Icon: Sun },
              { value: 'dark', label: t('settings.themeDark'), Icon: Moon },
              { value: 'system', label: t('settings.themeSystem'), Icon: Monitor }
            ].map(({ value, label, Icon }) => (
              <button
                key={value}
                type="button"
                onClick={() => setTheme(value as ThemeMode)}
                className={cn(
                  'flex flex-col items-center gap-1.5 py-2 px-3 rounded-lg border-2 transition-all',
                  currentTheme === value
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border bg-secondary/50 text-muted-foreground hover:border-primary/40 hover:bg-secondary'
                )}
              >
                <Icon className="w-5 h-5" />
                <span className="text-xs font-medium">{label}</span>
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground mt-2">
            {currentTheme === 'system' ? t('settings.themeDescSystem') : (currentTheme === 'dark' ? t('settings.themeDescDark') : t('settings.themeDescLight'))}
          </p>
        </div>

        <div className="border-t border-border/60 my-4" />

        <div>
          <div
                className="flex items-center justify-between w-full mb-3 cursor-pointer select-none group"
                onClick={() => { const next = !isPaletteCollapsed; setIsPaletteCollapsed(next); setColorPaletteCollapsed(next); }}
              >
                <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5 leading-none group-hover:text-foreground transition-colors">
                  <Palette className="w-3.5 h-3.5" />{t('settings.accentScheme')}
                </p>
                <ChevronDown className={`w-3.5 h-3.5 text-muted-foreground transition-transform ${isPaletteCollapsed ? '-rotate-90' : ''}`} />
              </div>
          <div className={isPaletteCollapsed ? 'hidden' : ''}>
          {/* 模式切换：两个小圆球，单选式。单色=清空第二色，渐变=无第二色时自动补浅色兜底 */}
          <div className="flex items-center gap-3 mb-2">
            {([
              { id: 'solid', label: t('settings.accentModeSolid'), fill: accent.color },
              {
                id: 'gradient',
                label: t('settings.accentModeGradient'),
                fill: `linear-gradient(135deg, ${accent.color}, ${accent.color2 ?? derivePartnerColor(accent.color)})`,
              },
            ] as const).map((m) => {
              const selected = m.id === 'gradient' ? derived.isGradient : !derived.isGradient;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={m.label}
                  onClick={() => {
                    if (m.id === 'gradient') {
                      if (derived.isGradient) return;
                      const color2 = derivePartnerColor(accent.color);
                      setAccent({ color: accent.color, color2, angle: accent.angle ?? 135 });
                      setAccentInput(accent.color);
                      setAccent2Input(color2);
                      return;
                    }
                    if (!derived.isGradient) return;
                    setAccent({ color: accent.color });
                    setAccentInput(accent.color);
                    setAccent2Input('');
                  }}
                  className={cn(
                    'flex items-center gap-1.5 rounded-full pl-1 pr-2.5 py-1 text-xs transition-colors',
                    selected
                      ? 'bg-primary/10 text-primary ring-1 ring-primary/40'
                      : 'text-muted-foreground hover:bg-secondary/60',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'w-4 h-4 rounded-full shrink-0',
                      selected ? 'ring-2 ring-primary ring-offset-2 ring-offset-background' : 'ring-1 ring-border',
                    )}
                    style={{ background: m.fill }}
                  />
                  {m.label}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {/* 主色输入 */}
            <label className="flex items-center gap-2 rounded-lg border border-border bg-secondary/40 px-2.5 py-2 focus-within:border-primary/60 transition-colors">
              <span
                className="w-6 h-6 rounded-md shrink-0 ring-1 ring-border/40"
                style={{ background: accent.color }}
              />
              <input
                type="text"
                inputMode="text"
                autoComplete="off"
                spellCheck={false}
                value={accentInput}
                onChange={(e) => setAccentInput(e.target.value)}
                onBlur={commitAccent}
                onKeyDown={(e) => { if (e.key === 'Enter') commitAccent(); }}
                placeholder="#1677FF"
                className="w-full bg-transparent text-sm font-mono outline-none placeholder:text-muted-foreground/60"
              />
              <span className="text-[10px] text-muted-foreground shrink-0">{t('settings.accentMain')}</span>
            </label>
            {/* 第二色输入（留空即单色） */}
            <label className="flex items-center gap-2 rounded-lg border border-border bg-secondary/40 px-2.5 py-2 focus-within:border-primary/60 transition-colors">
              <span
                className="w-6 h-6 rounded-md shrink-0 ring-1 ring-border/40"
                style={{ background: derived.isGradient ? `linear-gradient(135deg, ${accent.color}, ${accent.color2})` : 'hsl(var(--muted))' }}
              />
              <input
                type="text"
                inputMode="text"
                autoComplete="off"
                spellCheck={false}
                value={accent2Input}
                onChange={(e) => setAccent2Input(e.target.value)}
                onBlur={commitAccent}
                onKeyDown={(e) => { if (e.key === 'Enter') commitAccent(); }}
                placeholder={t('settings.accentSecondPlaceholder')}
                className="w-full bg-transparent text-sm font-mono outline-none placeholder:text-muted-foreground/60"
              />
              <span className="text-[10px] text-muted-foreground shrink-0">{t('settings.accentSecond')}</span>
            </label>
          </div>
          {/* 渐变角度（仅渐变时出现） */}
          {derived.isGradient && (
            <div className="flex items-center gap-2 mt-2">
              <span className="text-xs text-muted-foreground shrink-0">{t('settings.accentAngle')}</span>
              <input
                type="range"
                min={0}
                max={360}
                step={5}
                value={accent.angle ?? 135}
                onChange={(e) => setAccent({ ...accent, angle: Number(e.target.value) })}
                className="flex-1 accent-[hsl(var(--primary))]"
              />
              <span className="text-xs font-mono text-muted-foreground w-10 text-right">{accent.angle ?? 135}°</span>
            </div>
          )}
          {/* 预览条 */}
          <div
            className="mt-2 h-9 rounded-lg flex items-center justify-center text-xs font-medium text-white shadow-sm"
            style={{
              background: derived.gradient ?? accent.color,
              color: derived.primaryForeground,
            }}
          >
            {derived.isGradient ? t('settings.accentPreviewGradient') : t('settings.accentPreviewSolid')}
          </div>
          {/* 纯色预设：旧版 16 套单色板，点选即清空渐变第二色，与手动自定义纯色互补 */}
          <div className="mt-3">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <p className="text-xs font-medium text-muted-foreground">{t('settings.solidTitle')}</p>
              <p className="text-[10px] text-muted-foreground/70">{t('settings.solidHint')}</p>
            </div>
            <div className="grid grid-cols-6 gap-1.5">
              {SOLID_PALETTES.map((p) => {
                const active = isSolidActive(p, accent);
                const label = t(`settings.solid${p.id.charAt(0).toUpperCase()}${p.id.slice(1)}`);
                return (
                  <button
                    key={p.id}
                    type="button"
                    title={label}
                    aria-label={label}
                    aria-pressed={active}
                    onClick={() => {
                      setAccent(toSolidConfig(p));
                      setAccentInput(p.color);
                      setAccent2Input('');
                    }}
                    className={cn(
                      'relative h-8 rounded-md ring-1 transition-all',
                      active
                        ? 'ring-2 ring-primary ring-offset-2 ring-offset-background'
                        : 'ring-border/40 hover:scale-105 active:scale-95',
                    )}
                    style={{ background: p.color }}
                  >
                    {active && (
                      <Check className="absolute inset-0 m-auto w-3.5 h-3.5 text-white drop-shadow" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
          {/* 莫奈色板：一键应用同族双色，与上方手动输入互补 */}
          <div className="mt-3">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <p className="text-xs font-medium text-muted-foreground">{t('settings.monetTitle')}</p>
              <p className="text-[10px] text-muted-foreground/70">{t('settings.monetHint')}</p>
            </div>
            {/* 12 套色板，6 列正好排成 6/6 两行，无空档 */}
            <div className="grid grid-cols-6 gap-1.5">
              {MONET_PALETTES.map((p) => {
                const active = isPaletteActive(p, accent);
                return (
                  <button
                    key={p.id}
                    type="button"
                    title={t(`settings.monet${p.id.charAt(0).toUpperCase()}${p.id.slice(1)}`)}
                    aria-label={t(`settings.monet${p.id.charAt(0).toUpperCase()}${p.id.slice(1)}`)}
                    aria-pressed={active}
                    onClick={() => {
                      // 整组写入，deriveAccent 会自动派生 --primary / --accent-gradient 等
                      setAccent(toAccentConfig(p));
                      setAccentInput(p.color);
                      setAccent2Input(p.color2);
                    }}
                    className={cn(
                      'relative h-8 rounded-md ring-1 transition-all',
                      active
                        ? 'ring-2 ring-primary ring-offset-2 ring-offset-background'
                        : 'ring-border/40 hover:scale-105 active:scale-95',
                    )}
                    style={{ background: `linear-gradient(135deg, ${p.color}, ${p.color2})` }}
                  >
                    {active && (
                      <Check className="absolute inset-0 m-auto w-3.5 h-3.5 text-white drop-shadow" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 mt-2">
            <p className="text-xs text-muted-foreground">
              {t('settings.accentHint')}
            </p>
            <button
              type="button"
              onClick={() => { setAccentInput(DEFAULT_ACCENT.color); setAccent2Input(''); resetAccent(); }}
              className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2 shrink-0"
            >
              {t('settings.accentReset')}
            </button>
          </div>
          </div>
        </div>
            <div className="flex items-center justify-between p-3 rounded-lg border border-border mt-4 bg-card">
          <div className="flex-1 min-w-0 pr-4">
            <p className="text-sm font-medium text-foreground">后台保活</p>
                        <p className="text-xs text-muted-foreground mt-0.5 text-pretty">开启后系统将忽略对本应用的电池优化限制。</p>
          </div>
          <Switch checked={keepAliveEnabled} onCheckedChange={handleKeepAlive} />
        </div>

        <div className="border-t border-border/60 mt-4 pt-4">
          <div
                className="flex items-center justify-between w-full mb-3 cursor-pointer select-none group"
                onClick={() => { const next = !isNotificationCollapsed; setIsNotificationCollapsed(next); setNotificationCollapsed(next); }}
              >
                <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5 leading-none group-hover:text-foreground transition-colors">
                  <Bell className="w-3.5 h-3.5" />{t('通知')}
                </p>
                <ChevronDown className={`w-3.5 h-3.5 text-muted-foreground transition-transform ${isNotificationCollapsed ? '-rotate-90' : ''}`} />
              </div>
          <div className={`space-y-2 ${isNotificationCollapsed ? 'hidden' : ''}`}>
            <div className="rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground">{t('编译完成')}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t('workflow 成功或失败时提醒')}
                  </p>
                </div>
                <Switch
                  checked={notifyCompile}
                  onCheckedChange={(v) => {
                    setNotifyCompile(v);
                    lsSet('notify_compile_done', v ? 'true' : 'false');

                    if (v && notifPermission === false) {
                      const bridge = (window as unknown as {
                        AndroidBridge?: { requestNotificationPermission?: () => void; checkNotificationPermission?: () => boolean };
                      }).AndroidBridge;
                      try {
                        bridge?.requestNotificationPermission?.();
                        setTimeout(() => {
                          try { setNotifPermission(bridge?.checkNotificationPermission?.() ?? null); } catch { /* ignore */ }
                        }, 1000);
                      } catch { /* ignore */ }
                    }
                  }}
                />
              </div>
              {notifyCompile && notifPermission === false && (
                <div className="mt-2 pt-2 border-t border-border/60 flex items-start gap-2">
                  <span className="text-destructive text-xs leading-5 shrink-0">⚠</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-destructive">
                      {t('系统通知权限未开启')}
                    </p>
                    <button
                      type="button"
                      className="text-xs text-primary hover:underline mt-0.5"
                      onClick={() => {
                        const bridge = (window as unknown as {
                          AndroidBridge?: { requestNotificationPermission?: () => void; openNotificationSettings?: () => void; checkNotificationPermission?: () => boolean };
                        }).AndroidBridge;
                        try {
                          bridge?.requestNotificationPermission?.();
                          setTimeout(() => {
                            try { setNotifPermission(bridge?.checkNotificationPermission?.() ?? null); } catch { /* ignore */ }
                          }, 1000);
                        } catch { /* ignore */ }
                      }}
                    >
                      {t('点击开启通知权限')}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                const next = !notifyDownload;
                setNotifyDownload(next);
                lsSet('notify_artifact_download', next ? 'true' : 'false');
              }}
              className="w-full flex items-center justify-between gap-3 p-3 rounded-lg border border-border hover:bg-secondary/50 transition-colors text-left"
            >
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground">{t('产物下载')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t('固件下载完成时提醒')}
                </p>
              </div>
              <Switch
                checked={notifyDownload}
                onCheckedChange={(v) => {
                  setNotifyDownload(v);
                  lsSet('notify_artifact_download', v ? 'true' : 'false');
                  try {
                    const bridge = (window as unknown as {
                      AndroidBridge?: { setDownloadNotify?: (v: boolean) => void };
                    }).AndroidBridge;
                    bridge?.setDownloadNotify?.(v);
                  } catch {}
                }}
                onClick={(e) => e.stopPropagation()}
              />
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !toastEnabled;
                setToastEnabled(next);
                lsSet('app_toast_enabled', next ? 'true' : 'false');
              }}
              className="w-full flex items-center justify-between gap-3 p-3 mt-3 rounded-lg border border-border hover:bg-secondary/50 transition-colors text-left"
            >
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground">{t('应用内提示')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t('开启后操作成功或失败时弹出文字提示')}
                </p>
              </div>
              <Switch
                checked={toastEnabled}
                onCheckedChange={(v) => {
                  setToastEnabled(v);
                  lsSet('app_toast_enabled', v ? 'true' : 'false');
                }}
                onClick={(e) => e.stopPropagation()}
              />
            </button>

          </div>
        </div>

        <div className="border-t border-border/60 mt-4 pt-4">
          <div
                className="flex items-center justify-between w-full mb-3 cursor-pointer select-none group"
                onClick={() => { const next = !isFeaturesCollapsed; setIsFeaturesCollapsed(next); setFeaturesCollapsed(next); }}
              >
                <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5 leading-none group-hover:text-foreground transition-colors">
                  <Zap className="w-3.5 h-3.5" />{t('功能')}
                </p>
                <ChevronDown className={`w-3.5 h-3.5 text-muted-foreground transition-transform ${isFeaturesCollapsed ? '-rotate-90' : ''}`} />
              </div>
          <div className={`space-y-2 ${isFeaturesCollapsed ? 'hidden' : ''}`}>
            <div className="pt-4 pb-2">
                <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5 leading-none mb-3">
                  <LayoutDashboard className="w-3.5 h-3.5" />{t('首页卡片与排序')}
                </p>
                <div className="space-y-2">
                  {cardOrder.map((id, index) => {
                    const cardData = {
                      stats: { title: '数据统计', desc: '首页顶部显示仓库数量、关注者等统计信息', state: dashboardStatsEnabled, setter: setDashboardStatsEnabled, flag: FEATURE_FLAGS.dashboardStats },
                      compileBoard: { title: '工作流状态', desc: '首页显示各仓库最近编译状态', state: compileBoardEnabled, setter: setCompileBoardEnabled, flag: FEATURE_FLAGS.compileBoard },
                      pinned: { title: '置顶仓库', desc: '首页显示固定在顶部的仓库卡片', state: dashboardPinnedEnabled, setter: setDashboardPinnedEnabled, flag: FEATURE_FLAGS.dashboardPinned },
                      feed: { title: '仓库动态', desc: '显示收藏仓库的最新 Release 动态', state: dashboardFeedEnabled, setter: setDashboardFeedEnabled, flag: FEATURE_FLAGS.dashboardFeed },
                      recentRepos: { title: '最近仓库', desc: '首页显示最近更新的仓库列表', state: dashboardRecentReposEnabled, setter: setDashboardRecentReposEnabled, flag: FEATURE_FLAGS.dashboardRecentRepos },
                      recentActivity: { title: '最近活动', desc: '首页显示 Push、Issue 等动态记录', state: dashboardRecentActivityEnabled, setter: setDashboardRecentActivityEnabled, flag: FEATURE_FLAGS.dashboardRecentActivity },
                      heatmap: { title: '贡献热力图', desc: '首页底部显示代码提交日历图', state: dashboardHeatmapEnabled, setter: setDashboardHeatmapEnabled, flag: FEATURE_FLAGS.dashboardHeatmap },
                    }[id];

                    if (!cardData) return null;

                    const showLimit = id === 'recentRepos' || id === 'recentActivity' || id === 'feed';
                    let currentLimit = 1;
                    let setLimitFn = (v: number) => {};

                    if (id === 'recentRepos') {
                      currentLimit = repoLimit;
                      setLimitFn = (v) => { setRepoLimit(v); setDashboardRepoLimit(v); };
                    } else if (id === 'recentActivity') {
                      currentLimit = activityLimit;
                      setLimitFn = (v) => { setActivityLimit(v); setDashboardActivityLimit(v); };
                    } else if (id === 'feed') {
                      currentLimit = feedLimit;
                      setLimitFn = (v) => { setFeedLimit(v); setDashboardFeedLimit(v); };
                    }

                    return (
                      <div key={id} className="flex flex-col gap-2 p-3 rounded-lg border border-border">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-foreground">{t(cardData.title)}</p>
                            <p className="text-xs text-muted-foreground mt-0.5">{t(cardData.desc)}</p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <div className="flex flex-col gap-0.5 mr-2">
                              <button type="button" disabled={index === 0} onClick={() => { const n = [...cardOrder]; [n[index-1], n[index]] = [n[index], n[index-1]]; setCardOrder(n); setDashboardCardOrder(n); }} className="p-1 hover:bg-secondary rounded disabled:opacity-30"><ChevronUp className="w-3.5 h-3.5 text-muted-foreground" /></button>
                              <button type="button" disabled={index === cardOrder.length - 1} onClick={() => { const n = [...cardOrder]; [n[index+1], n[index]] = [n[index], n[index+1]]; setCardOrder(n); setDashboardCardOrder(n); }} className="p-1 hover:bg-secondary rounded disabled:opacity-30"><ChevronDown className="w-3.5 h-3.5 text-muted-foreground" /></button>
                            </div>
                            <Switch checked={cardData.state} onCheckedChange={(v) => { cardData.setter(v); setFeatureFlag(cardData.flag as any, v); }} />
                          </div>
                        </div>

                        {id === 'compileBoard' && (
                          <div className="mt-1 pt-3 border-t border-border/50 space-y-3">
                            <p className="text-xs font-medium text-muted-foreground">{t('监控范围')}</p>
                            <div className="flex flex-col gap-2">
                              <button type="button" className={`flex flex-col text-left p-3 rounded-lg border-2 transition-all ${boardMode === 'smart' ? 'border-primary bg-primary/5' : 'border-border bg-card'}`} onClick={() => { setBoardMode('smart'); setCompileBoardMode('smart'); }}>
                                <span className="text-sm font-medium text-foreground">{t('智能模式')}</span>
                                <span className="text-xs text-muted-foreground mt-0.5">{t('监控最近推送的仓库')}</span>
                              </button>
                              {boardMode === 'smart' && (
                                <div className="flex items-center gap-2 pl-3">
                                  <span className="text-xs text-muted-foreground">{t('监控前')}</span>
                                  <input type="number" min={1} max={50} value={boardSmartCount} onChange={(e) => { const n = parseInt(e.target.value, 10) || 1; setBoardSmartCount(n); setCompileBoardSmartCount(n); }} className="w-16 h-7 px-2 text-xs text-right bg-secondary border border-border rounded-md focus:outline-none" />
                                  <span className="text-xs text-muted-foreground">{t('个仓库')}</span>
                                </div>
                              )}
                              <button type="button" className={`flex flex-col text-left p-3 rounded-lg border-2 transition-all ${boardMode === 'custom' ? 'border-primary bg-primary/5' : 'border-border bg-card'}`} onClick={() => { setBoardMode('custom'); setCompileBoardMode('custom'); }}>
                                <span className="text-sm font-medium text-foreground">{t('自定义模式')}</span>
                                <span className="text-xs text-muted-foreground mt-0.5">{t('手动勾选要监控的仓库')}</span>
                              </button>
                            </div>
                            {boardMode === 'custom' && (
                              <div className="flex items-center justify-between p-3 rounded-lg bg-secondary/50 border border-border mt-2">
                                <span className="text-xs text-muted-foreground">已选 <span className="font-semibold text-foreground">{boardCustomWorkflows.length}</span> 个</span>
                                <button type="button" className="h-7 px-3 text-xs bg-background border border-border rounded-md hover:bg-secondary transition-colors" onClick={() => openRepoPicker()}>选择仓库</button>
                              </div>
                            )}
                          </div>
                        )}

                        {showLimit && (
                          <div className="flex items-center justify-between gap-3 pt-3 mt-3 border-t border-border/50">
                            <span className="text-xs text-muted-foreground">{t('最多显示数量')}</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              className="w-12 h-7 px-2 text-xs text-right bg-secondary border border-border rounded-md focus:outline-none focus:ring-1 focus:ring-primary"
                              defaultValue={currentLimit}
                              onBlur={(e) => {
                                const val = parseInt(e.target.value, 10);
                                if (isNaN(val) || val < 1) {
                                  e.target.value = '1';
                                  setLimitFn(1);
                                } else {
                                  const finalVal = Math.min(50, val);
                                  e.target.value = String(finalVal);
                                  setLimitFn(finalVal);
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.currentTarget.blur();
                                }
                              }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="pt-4 pb-2">
                <div
                className="flex items-center justify-between w-full mb-3 cursor-pointer select-none group"
                onClick={() => { const next = !isMiscCollapsed; setIsMiscCollapsed(next); setMiscCollapsed(next); }}
              >
                <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5 leading-none group-hover:text-foreground transition-colors">
                  <Settings className="w-3.5 h-3.5" />{t('杂项')}
                </p>
                <ChevronDown className={`w-3.5 h-3.5 text-muted-foreground transition-transform ${isMiscCollapsed ? '-rotate-90' : ''}`} />
              </div>
                <div className={`space-y-2 ${isMiscCollapsed ? 'hidden' : ''}`}>
                  <button
              type="button"
              onClick={() => {
                const next = !fileTimeEnabled;
                setFileTimeEnabled(next);
                setFeatureFlag(FEATURE_FLAGS.fileTime, next);
              }}
              className="w-full flex items-center justify-between gap-3 p-3 rounded-lg border border-border hover:bg-secondary/50 transition-colors text-left"
            >
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground">{t('文件时间')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{t('文件列表显示最后提交时间')}</p>
              </div>
              <Switch
                checked={fileTimeEnabled}
                onCheckedChange={(v) => {
                  setFileTimeEnabled(v);
                  setFeatureFlag(FEATURE_FLAGS.fileTime, v);
                }}
                onClick={(e) => e.stopPropagation()}
              />
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !sortIncludeDirs;
                setSortIncludeDirs(next);
                setFeatureFlag(FEATURE_FLAGS.sortIncludeDirs, next);
              }}
              className="w-full flex items-center justify-between gap-3 p-3 rounded-lg border border-border hover:bg-secondary/50 transition-colors text-left"
            >
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground">{t('文件夹参与时间排序')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{t('关闭时文件夹始终置顶，开启后按时间混合排序')}</p>
              </div>
              <Switch
                checked={sortIncludeDirs}
                onCheckedChange={(v) => {
                  setSortIncludeDirs(v);
                  setFeatureFlag(FEATURE_FLAGS.sortIncludeDirs, v);
                }}
                onClick={(e) => e.stopPropagation()}
              />
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !showFileSize;
                setShowFileSize(next);
                setFeatureFlag(FEATURE_FLAGS.showFileSize, next);
              }}
              className="w-full flex items-center justify-between gap-3 p-3 rounded-lg border border-border hover:bg-secondary/50 transition-colors text-left"
            >
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground">{t('显示文件大小')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{t('在文件列表中显示文件/文件夹大小')}</p>
              </div>
              <Switch
                checked={showFileSize}
                onCheckedChange={(v) => {
                  setShowFileSize(v);
                  setFeatureFlag(FEATURE_FLAGS.showFileSize, v);
                }}
                onClick={(e) => e.stopPropagation()}
              />
            </button>
            {debugUnlocked && (
              <button
                type="button"
                onClick={() => {
                  const next = !debugEnabled;
                  setDebugEnabled(next);
                  setFeatureFlag(FEATURE_FLAGS.debugMode, next);
                }}
                className="w-full flex items-center justify-between gap-3 p-3 rounded-lg border border-border hover:bg-secondary/50 transition-colors text-left"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground">{t('调试模式')}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{t('采集核心与产物下载日志，供导出排查')}</p>
                </div>
                <Switch
                  checked={debugEnabled}
                  onCheckedChange={(v) => {
                    setDebugEnabled(v);
                    setFeatureFlag(FEATURE_FLAGS.debugMode, v);
                  }}
                  onClick={(e) => e.stopPropagation()}
                />
              </button>
            )}
            {debugUnlocked && debugEnabled && (
              <button
                type="button"
                onClick={() => { refreshDebugLog(); setDebugLogOpen(true); }}
                className="w-full flex items-center justify-between gap-3 p-3 rounded-lg border border-border hover:bg-secondary/50 transition-colors text-left"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground">{t('查看调试日志')}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{t('复制或下载到系统下载目录')}</p>
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground" />
              </button>
            )}
                </div>
              </div>

          </div>
        </div>
      </SectionGroup>

      <SectionGroup
        id="account"
        title={t('settings.accountToken')}
        icon={<Key className="w-4 h-4" />}
        collapsed={collapsed['account'] ?? true}
        onToggle={toggleSection}
      >
        {rateLimit && (
          <div>
            <div className="flex items-center justify-between mb-3">
              <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5" />API 速率限制
              </p>
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:bg-secondary h-7 text-xs"
                onClick={() => { void refreshRateLimit(); }}
                disabled={rateRefreshing}
              >
                <RefreshCw className={`w-3 h-3 mr-1 ${rateRefreshing ? 'animate-spin' : ''}`} />
                刷新
              </Button>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">剩余请求</span>
                <span className={cn(
                  'font-mono font-medium',
                  rateLimit.remaining > 1000 ? 'text-success' :
                  rateLimit.remaining > 100 ? 'text-warning' : 'text-destructive'
                )}>
                  {rateLimit.remaining} / {rateLimit.limit}
                </span>
              </div>
              <div className="w-full h-2 bg-secondary rounded-full overflow-hidden">
                <div
                  className={cn(
                    'h-full rounded-full transition-all',
                    rateLimit.remaining > 1000 ? 'bg-success' :
                    rateLimit.remaining > 100 ? 'bg-warning' : 'bg-destructive'
                  )}
                  style={{ width: `${(rateLimit.remaining / rateLimit.limit) * 100}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                重置时间：{new Date(rateLimit.reset * 1000).toLocaleTimeString('zh-CN')}
              </p>
            </div>
          </div>
        )}

        {rateLimit && <div className="border-t border-border/60" />}

        {token && (
          <div>
            <p className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-1.5">
              <Key className="w-3.5 h-3.5" />当前 Token
            </p>
            <div className="relative">
              <Input
                type={showToken ? 'text' : 'password'}
                value={showToken ? token : maskedToken}
                readOnly
                className="bg-secondary border-border text-foreground pr-10 font-mono text-sm"
              />
              <button
                type="button"
                onClick={() => setShowToken(!showToken)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-xs text-muted-foreground mt-1.5 flex items-center gap-1">
              <Info className="w-3 h-3" />令牌仅保存在本地浏览器中
            </p>
          </div>
        )}

        {token && <div className="border-t border-border/60" />}

        <div>
          <p className="text-xs font-medium text-muted-foreground mb-2">更新 Token</p>
          <div className="space-y-2">
            <div className="space-y-1">
              <Label className="text-sm font-normal text-foreground">新 Personal Access Token</Label>
              <div className="relative">
                <Input
                  type={showNewToken ? 'text' : 'password'}
                  value={newToken}
                  onChange={(e) => setNewToken(e.target.value)}
                  placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                  className="bg-secondary border-border text-foreground placeholder:text-muted-foreground pr-10 font-mono text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowNewToken(!showNewToken)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showNewToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <Button
              className="bg-primary text-primary-foreground hover:bg-primary/90"
              onClick={handleUpdateToken}
              disabled={updatingToken || !newToken.trim()}
            >
              {updatingToken ? '验证中...' : '更新令牌'}
            </Button>
          </div>
        </div>
      </SectionGroup>

      {AI_ENABLED && AiSettingsSection && (
        <Suspense fallback={null}>
          <AiSettingsSection />
        </Suspense>
      )}

      <SectionGroup
        id="visit"
        title={t('settings.visitStats')}
        icon={<TrendingUp className="w-4 h-4" />}
        collapsed={collapsed['visit'] ?? true}
        onToggle={toggleSection}
      >
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground flex items-center gap-1">
            <Activity className="w-3 h-3" />
            全网真实访问数据，按客户端 IP 去重计算 UV
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs gap-1"
            onClick={loadVisitStats}
            disabled={visitLoading}
          >
            <RefreshCw className={cn('w-3 h-3', visitLoading && 'animate-spin')} />
            刷新
          </Button>
        </div>

        {visitError && (
          <div className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2">
            {visitError}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          {summaryCards.map(card => (
            <div key={card.label} className="bg-secondary/50 rounded-lg p-3 flex items-center gap-3">
              <div className={cn('shrink-0', card.color)}>{card.icon}</div>
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">{card.label}</p>
                {visitLoading ? (
                  <div className="h-7 w-12 bg-muted animate-pulse rounded mt-0.5" />
                ) : (
                  <p className="text-xl font-bold font-mono text-foreground leading-tight">{card.value}</p>
                )}
              </div>
            </div>
          ))}
        </div>

        <div>
          <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5 leading-none mb-3">
            <BarChart3 className="w-3.5 h-3.5" />近 7 天访问趋势
          </p>
          {visitLoading ? (
            <div className="h-[180px] bg-secondary/30 rounded-lg flex items-center justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
            </div>
          ) : !visitDays.some(d => d.pv > 0 || d.uv > 0) ? (
            <div className="flex flex-col items-center justify-center py-8 gap-2 bg-secondary/30 rounded-lg">
              <TrendingUp className="w-8 h-8 text-muted-foreground/40" />
              <p className="text-sm text-muted-foreground">暂无访问数据</p>
              <p className="text-xs text-muted-foreground/70">浏览应用页面后将自动记录</p>
            </div>
          ) : (
            <div className="w-full min-w-0 overflow-hidden">
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={visitDays} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'hsl(var(--card))',
                      border: '1px solid hsl(var(--border))',
                      borderRadius: '8px',
                      fontSize: 12,
                    }}
                    labelStyle={{ color: 'hsl(var(--foreground))' }}
                    cursor={{ fill: 'hsl(var(--secondary))' }}
                  />
                  <Legend
                    layout="horizontal"
                    wrapperStyle={{ paddingTop: 8, fontSize: 12 }}
                  />
                  <Bar dataKey="pv" name="PV 访问量" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="uv" name="UV 独立访客" fill="hsl(var(--primary) / 0.4)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <p className="text-xs text-muted-foreground">
          UV 基于客户端 IP 的 SHA-256 哈希计算，不存储明文 IP，符合隐私保护要求。
        </p>
      </SectionGroup>

      <SectionGroup
        id="danger"
        title={t('settings.about')}
        icon={<Info className="w-4 h-4" />}
        collapsed={collapsed['danger'] ?? true}
        onToggle={toggleSection}
        onLongPress={handleAboutLongPress}
      >
        <div>
          <p className="text-xs font-medium text-muted-foreground mb-2">{t('settings.about')}</p>
          <div className="space-y-3">
            <div className="space-y-1.5 text-xs text-muted-foreground">
              <p>GitHub 管理器 v{import.meta.env.VITE_APP_VERSION || '1.0.local'}</p>
              <p>基于 GitHub REST API v2022-11-28</p>
              <p>使用 React + TypeScript + Tailwind CSS 构建</p>
            </div>
            {updateInfo && (
              <div className="flex items-start gap-3 p-3 rounded-lg bg-primary/10 border border-primary/20">
                <ArrowUpCircle className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0 space-y-1">
                  <p className="text-xs font-medium text-primary">新版本 {updateInfo.version} 可用</p>
                  {updateInfo.releaseNotes && (
                    <p className="text-xs text-muted-foreground line-clamp-2 text-pretty">{updateInfo.releaseNotes}</p>
                  )}
                </div>
                {updateInfo.downloadUrl && (
                  <Button
                    size="sm"
                    className="h-7 text-xs px-2 bg-primary text-primary-foreground hover:bg-primary/90 shrink-0"
                    onClick={(e) => {
                      e.preventDefault();
                      const bridge = (window as unknown as { AndroidBridge?: { downloadFile?: (u: string, f: string, t: string) => void } }).AndroidBridge;
                      if (bridge?.downloadFile) {
                        const filename = updateInfo.downloadUrl.split('/').pop() || 'update.apk';
                        const token = localStorage.getItem('github_manager_token') || '';
                        bridge.downloadFile(updateInfo.downloadUrl, filename, token);
                      } else {
                        window.open(updateInfo.downloadUrl, '_blank', 'noopener,noreferrer');
                      }
                    }}
                  >
                    下载
                  </Button>
                )}
              </div>
            )}
            {checkState === 'latest' && !updateInfo && (
              <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-green-500/10 border border-green-500/20">
                <svg className="w-4 h-4 text-green-500 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 6L9 17l-5-5" />
                </svg>
                <p className="text-xs text-green-700 dark:text-green-400 font-medium">已是最新版本</p>
              </div>
            )}
            {checkState === 'error' && (
              <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-destructive/10 border border-destructive/20">
                <svg className="w-4 h-4 text-destructive shrink-0 mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <p className="text-xs text-destructive text-pretty">{checkErrorMsg}</p>
              </div>
            )}
            {isAndroid && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs border-border"
                onClick={handleCheckUpdate}
                disabled={checkState === 'checking'}
              >
                {checkState === 'checking' ? (
                  <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />检查中…</>
                ) : (
                  <><RefreshCw className="w-3.5 h-3.5 mr-1.5" />检查更新</>
                )}
              </Button>
            )}
          </div>
        </div>

        <div className="border-t border-border/60" />

        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full border border-border shrink-0 overflow-hidden">
            <img
              src="https://miaoda-conversation-file.cdn.bcebos.com/user-a7uyohzdep6o/app-bgc5z86utjwh/20260513/头像.png"
              alt="作者头像"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="flex-1 min-w-0 space-y-0.5">
            <p className="text-sm text-foreground truncate">作者：MT 论坛练习时长两年半的水怪</p>
            <p className="text-xs text-muted-foreground">
              反馈邮箱：
              <a
                href="mailto:3214931827@qq.com"
                className="hover:text-primary transition-colors underline underline-offset-2 decoration-border hover:decoration-primary"
              >
                3214931827@qq.com
              </a>
            </p>
          </div>
        </div>
      </SectionGroup>

      {user && <EditProfileDialog open={editOpen} onOpenChange={setEditOpen} />}

      <Dialog open={debugLogOpen} onOpenChange={(o) => { setDebugLogOpen(o); if (o) refreshDebugLog(); }}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('调试日志')}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[50vh] min-h-[120px] overflow-y-auto rounded-lg bg-secondary/40 border border-border p-3">
            <pre className="text-xs font-mono whitespace-pre-wrap break-all text-foreground">{debugLogText}</pre>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={handleClearDebugLog}>
              <Trash2 className="w-3.5 h-3.5 mr-1.5" />{t('清空')}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void handleCopyDebugLog()}>
              <Copy className="w-3.5 h-3.5 mr-1.5" />{t('复制')}
            </Button>
            <Button size="sm" onClick={handleDownloadDebugLog}>
              <Download className="w-3.5 h-3.5 mr-1.5" />{t('下载')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
      <DialogContent
        className="max-w-[calc(100%-2rem)] md:max-w-lg bg-card border-border flex flex-col h-[35vh] max-h-[35vh] overflow-hidden"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center gap-2">
            {t('选择监控仓库')}
          </DialogTitle>
        </DialogHeader>
        <Input
          placeholder={t('搜索仓库...')}
          value={pickerQuery}
          onChange={(e) => setPickerQuery(e.target.value)}
          className="bg-secondary border-border text-foreground shrink-0"
        />
        <div className="flex-1 overflow-y-auto space-y-2 min-h-0">
          {pickerLoading && pickerRepos.length === 0 ? (
            <div className="space-y-2">
              {[1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} className="h-12 bg-muted rounded" />
              ))}
            </div>
          ) : pickerRepos.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 p-6 text-center">
              <p className="text-xs text-muted-foreground">{pickerError ? `${t('加载失败')}：${pickerError}` : t('暂无仓库')}</p>
              {pickerError && (
                <Button variant="ghost" size="sm" className="h-7 px-3 text-xs" onClick={() => void loadPickerRepos()}>
                  {t('重试')}
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              {pickerRepos
                .filter((r) => {
                  const q = pickerQuery.trim().toLowerCase();
                  if (!q) return true;
                  if (r.full_name.toLowerCase().includes(q)) return true;
                  const wfs = pickerWorkflows.get(r.full_name) || [];
                  return wfs.some((w) => w.name.toLowerCase().includes(q));
                })
                .map((r) => {
                  const q = pickerQuery.trim().toLowerCase();
                  const wfs = pickerWorkflows.get(r.full_name) || [];
                  const wfsLoading = pickerWorkflowsLoading.has(r.full_name);
                  const hasWorkflowMatch = !!q && wfs.length > 0 && wfs.some((w) => w.name.toLowerCase().includes(q));
                  const isExpanded = pickerExpanded.has(r.full_name) || hasWorkflowMatch;
                  const selectedCount = wfs.filter((w) =>
                    pickerSelected.has(`${r.full_name}#${w.id}`),
                  ).length;
                  const allSelected = wfs.length > 0 && selectedCount === wfs.length;

                  return (
                    <div key={r.id} className="rounded-md border border-border overflow-hidden">

                      <div className={`flex items-center gap-1 transition-colors ${selectedCount > 0 ? 'bg-primary/10' : 'bg-secondary/30'}`}>
                        <button
                          type="button"
                          onClick={() => toggleRepoExpand(r.full_name)}
                          className="flex-1 flex items-center gap-2 p-2 text-left min-w-0"
                        >
                          <ChevronRight
                            className={`w-3.5 h-3.5 text-muted-foreground shrink-0 transition-transform ${isExpanded ? 'rotate-90' : ''}`}
                          />
                          <span className={`flex-1 min-w-0 text-sm truncate ${selectedCount > 0 ? 'text-primary font-medium' : 'text-foreground'}`}>
                            {highlightMatch(r.full_name, q)}
                          </span>

                          {wfs.length > 0 && (
                            <div className="flex items-center gap-1 shrink-0 mr-1">
                              {selectedCount > 0 && (
                                <span className="text-[10px] text-primary">
                                  {selectedCount}/{wfs.length}
                                </span>
                              )}
                              {allSelected ? (
                                <CheckSquare className="w-4 h-4 text-primary" />
                              ) : selectedCount > 0 ? (
                                <MinusSquare className="w-4 h-4 text-primary" />
                              ) : (
                                <Square className="w-4 h-4 text-muted-foreground/30" />
                              )}
                            </div>
                          )}

                        </button>

                        {wfs.length > 0 && (
                          <button
                            type="button"
                            onClick={() => togglePickerRepo(r.full_name)}
                            className="px-2 py-1.5 text-[10px] text-muted-foreground hover:text-primary shrink-0"
                          >
                            {allSelected ? t('取消') : t('全选')}
                          </button>
                        )}

                      </div>

                      {isExpanded && (
                        <div className="divide-y divide-border">
                          {wfsLoading ? (
                            <div className="p-2 space-y-1">
                              <Skeleton className="h-6 bg-muted rounded" />
                              <Skeleton className="h-6 bg-muted rounded" />
                            </div>
                          ) : wfs.length === 0 ? (
                            <p className="p-2 text-xs text-muted-foreground text-center">
                              {t('该仓库无工作流')}
                            </p>
                          ) : (
                            wfs.map((w) => {
                              const key = `${r.full_name}#${w.id}`;
                              const checked = pickerSelected.has(key);
                              return (
                                <button
                                  key={w.id}
                                  type="button"
                                  onClick={() => togglePickerWorkflow(r.full_name, w.id)}
                                  className={`w-full flex items-center gap-2 p-2 pl-7 text-left transition-colors ${checked ? 'bg-primary/5' : 'hover:bg-secondary'}`}
                                >
                                  {checked
                                    ? <CheckSquare className="w-3.5 h-3.5 text-primary shrink-0" />
                                    : <Square className="w-3.5 h-3.5 text-muted-foreground shrink-0" />}
                                  <span className="flex-1 min-w-0 text-xs text-foreground truncate">
                                    {highlightMatch(w.name, q)}
                                  </span>
                                  <span className="text-[10px] text-muted-foreground font-mono truncate max-w-[100px]">
                                    {w.path.split('/').pop()}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
                </div>
        <DialogFooter className="flex flex-row justify-end gap-3 mt-6 sm:space-x-0" >
          <Button
            variant="ghost"
            className="min-w-[80px] px-4 border border-border text-muted-foreground hover:bg-secondary"
            onClick={() => setPickerOpen(false)}
          >
            {t('取消')}
          </Button>
          <Button
            className="min-w-[100px] px-6 bg-primary text-primary-foreground hover:bg-primary/90"
            onClick={saveRepoPicker}
          >
            {t('保存')} ({pickerSelected.size})
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    </div>
  );
}
