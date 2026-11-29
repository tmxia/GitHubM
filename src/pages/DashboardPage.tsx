
import {

  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  memo } from 'react';
import { lsGet, lsGetJSON } from '@/lib/storage';
import { useNavigate } from 'react-router-dom';
import {BookOpen,
  Star,
  GitFork,
  Users,
  Eye,
  Clock,
  Activity,
  ExternalLink,
  Pin,
  Lock,
  Globe,
  Flame,
  Loader2,
  CheckCircle2,
  XCircle
,
  Ban,
  MinusCircle, Workflow, Package} from 'lucide-react';
import StarredFeedCard from '@/components/home/StarredFeedCard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useAuth } from '@/contexts/AuthContext';
import { useNowTick } from '@/hooks/use-now-tick';
import { getUserRepos, getCommits, formatRelativeTime, formatNumber, getLanguageColor, getStarredCount, getRepo, getWorkflowRuns } from '@/services/github';
import { gqlGetContributions, gqlGetPinnedRepos } from '@/services/github-graphql';
import type { GitHubRepo, GitHubEvent, ContributionCalendar, GQL_PinnedRepo } from '@/types/types';
import { toast } from 'sonner';
import { pageCache } from '@/lib/page-cache';
import { registerCompileWatch } from '@/lib/compilePoller';
import {
  FEATURE_FLAGS,
  getDashboardCardOrder,
  type DashboardCardId,
  getFeatureFlag,
  subscribeFeatureFlags,
  getCompileBoardMode,
  getCompileBoardSmartCount,
  getCompileBoardCustomRepos,
  getCompileBoardCustomWorkflows,
  setCompileBoardCustomWorkflows,
  subscribeCompileBoardConfig,
  type MonitoredWorkflow,
  getDashboardRepoLimit,
  getDashboardFeedLimit,
  getDashboardActivityLimit
} from '@/lib/preferences';;
import { rememberHomeScroll, readHomeScroll, clearHomeScroll } from '@/lib/scrollRestore';
import PullToRefresh from '@/components/common/PullToRefresh';
import i18n from "@/i18n";

function getContributionClass(level: string, count: number): string {
  if (count === 0) return 'bg-secondary';
  switch (level) {
    case 'FIRST_QUARTILE': return 'bg-primary/25';
    case 'SECOND_QUARTILE': return 'bg-primary/50';
    case 'THIRD_QUARTILE': return 'bg-primary/75';
    case 'FOURTH_QUARTILE': return 'bg-primary';
    default: return 'bg-secondary';
  }
}

const ContributionHeatmap = memo(function ContributionHeatmap({
  calendar,
  loading,
}: {
  calendar: ContributionCalendar | null;
  loading: boolean;
}) {
  const weekdayLabels = [i18n.t('日'), '', i18n.t('二'), '', i18n.t('四'), '', i18n.t('六')];

  if (loading) {
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Skeleton className="h-4 w-32 bg-muted" />
          <Skeleton className="h-4 w-20 bg-muted" />
        </div>
        <Skeleton className="h-28 w-full bg-muted rounded" />
      </div>
    );
  }

  if (!calendar) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <span className="text-sm font-medium text-foreground flex items-center gap-2">
          <Flame className="w-4 h-4 text-primary" />
          {i18n.t('贡献热力图')}</span>
        <Badge variant="outline" className="text-xs border-border text-muted-foreground">
          {i18n.t('今年共')}<span className="text-foreground font-semibold mx-1">{calendar.totalContributions.toLocaleString()}</span> {i18n.t('次贡献')}</Badge>
      </div>

      <TooltipProvider>
        <div className="w-full min-w-0 overflow-x-auto">
          <div className="inline-flex gap-1 min-w-max">
            <div className="flex flex-col gap-px pt-5">
              {weekdayLabels.map((label, i) => (
                <div key={i} className="h-3 flex items-center">
                  <span className="text-[9px] text-muted-foreground w-3 leading-none">{label}</span>
                </div>
              ))}
            </div>
            {calendar.weeks.map((week, wi) => {
              const firstDayDate = new Date(week.firstDay);
              const showMonth = wi === 0 || firstDayDate.getDate() <= 7;
              const monthName = showMonth
                ? firstDayDate.toLocaleDateString('zh-CN', { month: 'short' })
                : '';

              return (
                <div key={wi} className="flex flex-col gap-px">
                  <div className="h-4 flex items-end">
                    {showMonth && (
                      <span className="text-[9px] text-muted-foreground leading-none whitespace-nowrap">
                        {monthName}
                      </span>
                    )}
                  </div>
                  {Array.from({ length: 7 }).map((_, di) => {
                    const day = week.contributionDays.find((d) => d.weekday === di);
                    if (!day) return <div key={di} className="w-3 h-3 rounded-sm bg-transparent" />;
                    return (
                      <Tooltip key={di}>
                        <TooltipTrigger asChild>
                          <div
                            className={`w-3 h-3 rounded-sm cursor-default transition-opacity hover:opacity-80 ${getContributionClass(day.contributionLevel, day.contributionCount)}`}
                          />
                        </TooltipTrigger>
                        <TooltipContent side="top" className="bg-popover border-border text-xs text-foreground">
                          {day.date}：{day.contributionCount > 0 ? `${day.contributionCount} 次贡献` : i18n.t('无贡献')}
                        </TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </TooltipProvider>

      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span>{i18n.t('少')}</span>
        {['bg-secondary', 'bg-primary/25', 'bg-primary/50', 'bg-primary/75', 'bg-primary'].map((cls, i) => (
          <div key={i} className={`w-3 h-3 rounded-sm ${cls}`} />
        ))}
        <span>{i18n.t('多')}</span>
      </div>
    </div>
  );
});
const PinnedRepoCard = memo(function PinnedRepoCard({ repo }: { repo: GQL_PinnedRepo }) {
  const navigate = useNavigate();
  const [owner, name] = repo.nameWithOwner.split('/');
  return (
    <button
      type="button"
      className="w-full text-left bg-secondary/30 border border-border rounded-lg p-3 hover:bg-secondary/60 transition-colors group"
      onClick={() => { rememberHomeScroll(); navigate(`/repos/${repo.nameWithOwner}`); }}
    >
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          {repo.isPrivate
            ? <Lock className="w-3 h-3 text-muted-foreground shrink-0" />
            : <Globe className="w-3 h-3 text-muted-foreground shrink-0" />}
          <span className="text-sm font-semibold text-accent group-hover:underline truncate">{name}</span>
        </div>
        <span className="text-xs text-muted-foreground shrink-0">{owner}</span>
      </div>
      {repo.description && (
        <p className="text-xs text-muted-foreground line-clamp-2 text-pretty mb-2">{repo.description}</p>
      )}
      <div className="flex items-center gap-3">
        {repo.primaryLanguage && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: repo.primaryLanguage.color || '#8b949e' }}
            />
            {repo.primaryLanguage.name}
          </span>
        )}
        {repo.stargazerCount > 0 && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Star className="w-3 h-3" />{formatNumber(repo.stargazerCount)}
          </span>
        )}
        {repo.forkCount > 0 && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <GitFork className="w-3 h-3" />{formatNumber(repo.forkCount)}
          </span>
        )}
      </div>
    </button>
  );
});

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
  onProgress?: (partial: R[]) => void,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;
  let completed = 0;

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (true) {
        const i = index++;
        if (i >= items.length) return;
        try {
          results[i] = await fn(items[i]);
        } catch {
          results[i] = undefined as unknown as R;
        }
        completed++;
        if (onProgress && completed % 3 === 0) {
          onProgress(results.slice());
        }
      }
    },
  );
  await Promise.all(workers);
  if (onProgress) onProgress(results.slice());
  return results;
}
function fmtDuration(startIso: string | null | undefined, endIso: string | null | undefined): string {
  if (!startIso) return '—';
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  const ms = end - start;
  if (ms < 0 || !isFinite(ms)) return '—';
  if (ms < 1000) return `${ms}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  if (min < 60) return `${min}m ${remSec}s`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${hr}h ${remMin}m`;
}

export default function DashboardPage() {
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();
  /** 首页卡片跳转：先记录返回位置/锚点，再导航，保证返回时能回到原位置。 */
  const goHome = (path: string, anchorId?: string) => {
    rememberHomeScroll(anchorId);
    navigate(path);
  };
  const dashboardCacheKey = `dashboard:${user?.login ?? ''}`;
  const dashboardCompileKey = `${dashboardCacheKey}:compile`;
  // 挂载前同步读首页缓存（含过期快照）：从子页面返回时命中，首帧即渲染已缓存卡片，避免先闪骨架再异步回填
  const [bootHome] = useState(() => {
    if (!user?.login) return null;
    return pageCache.getStale<{
      repos: GitHubRepo[];
      events: GitHubEvent[];
      calendar: ContributionCalendar | null;
      pinnedRepos: GQL_PinnedRepo[];
      starredCount: number | null;
    }>(dashboardCacheKey)?.data ?? null;
  });
  const [bootCompile] = useState<Array<{ repo: GitHubRepo; workflow?: import('@/types/types').GitHubWorkflow; run: import('@/types/types').GitHubWorkflowRun | null }> | null>(() => {
    if (!user?.login) return null;
    return (pageCache.getStale(dashboardCompileKey)?.data ?? null) as Array<{ repo: GitHubRepo; workflow?: import('@/types/types').GitHubWorkflow; run: import('@/types/types').GitHubWorkflowRun | null }> | null;
  });
  const [repos, setRepos] = useState<GitHubRepo[]>(bootHome?.repos ?? []);
  const [events, setEvents] = useState<GitHubEvent[]>(bootHome?.events ?? []);
  const [loading, setLoading] = useState(bootHome == null);

  const [calendar, setCalendar] = useState<ContributionCalendar | null>(bootHome?.calendar ?? null);
  const [calendarLoading, setCalendarLoading] = useState(bootHome == null);
  const [pinnedRepos, setPinnedRepos] = useState<GQL_PinnedRepo[]>(bootHome?.pinnedRepos ?? []);
  const [pinnedLoading, setPinnedLoading] = useState(bootHome == null);
  const [starredCount, setStarredCount] = useState<number | null>(bootHome?.starredCount ?? null);
  const [compileStatus, setCompileStatus] = useState(bootCompile ?? []);
  const [compileLoading, setCompileLoading] = useState(bootCompile == null);

  const compileStatusRef = useRef<typeof compileStatus>([]);
  useEffect(() => { compileStatusRef.current = compileStatus; }, [compileStatus]);
  const [compileEnabled, setCompileEnabled] = useState(() => getFeatureFlag(FEATURE_FLAGS.compileBoard));
  const [showStats, setShowStats] = useState(() => getFeatureFlag(FEATURE_FLAGS.dashboardStats));
  const [cardOrder, setCardOrder] = useState<DashboardCardId[]>(() => getDashboardCardOrder());
  const [repoLimit, setRepoLimit] = useState(() => getDashboardRepoLimit());
  const [feedRefreshTrigger, setFeedRefreshTrigger] = useState(0);
  // 相对时间定时重算：后台不 tick，回前台补一次；间隔 30s 适配分钟/小时粒度。
  useNowTick(30_000);
  const [feedLimit, setFeedLimit] = useState(() => getDashboardFeedLimit());
  const [activityLimit, setActivityLimit] = useState(() => getDashboardActivityLimit());
  const [showPinned, setShowPinned] = useState(() => getFeatureFlag(FEATURE_FLAGS.dashboardPinned));
  const [showRecentRepos, setShowRecentRepos] = useState(() => getFeatureFlag(FEATURE_FLAGS.dashboardRecentRepos));
  const [showRecentActivity, setShowRecentActivity] = useState(() => getFeatureFlag(FEATURE_FLAGS.dashboardRecentActivity));
  const [showHeatmap, setShowHeatmap] = useState(() => getFeatureFlag(FEATURE_FLAGS.dashboardHeatmap));
  const [boardMode, setBoardMode] = useState(() => getCompileBoardMode());
  const [boardSmartCount, setBoardSmartCount] = useState(() => getCompileBoardSmartCount());
  const [boardCustomRepos, setBoardCustomRepos] = useState<string[]>(() => getCompileBoardCustomRepos());
  const [boardCustomWorkflows, setBoardCustomWorkflows] = useState<MonitoredWorkflow[]>(() => getCompileBoardCustomWorkflows());

  const [customRepoObjects, setCustomRepoObjects] = useState<GitHubRepo[]>([]);

  useEffect(() => {
    if (boardMode !== 'custom' || (boardCustomWorkflows.length === 0 && boardCustomRepos.length === 0)) {
      setCustomRepoObjects([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const inHome = new Map(repos.map((r) => [r.full_name, r]));
      const neededRepos = boardCustomWorkflows.length > 0
        ? Array.from(new Set(boardCustomWorkflows.map((w) => w.repoFullName)))
        : boardCustomRepos;
      const missing = neededRepos.filter((fn) => !inHome.has(fn));
      const fetched: GitHubRepo[] = [];
      for (const fn of missing) {
        const [owner, name] = fn.split('/');
        if (!owner || !name) continue;
        try {
          const r = await getRepo(owner, name);
          fetched.push(r);
        } catch { /* 忽略 */ }
      }
      if (!cancelled) setCustomRepoObjects(fetched);
    })();
    return () => { cancelled = true; };
  }, [boardMode, boardCustomWorkflows, boardCustomRepos, repos]);

  const monitoredItems = useMemo(() => {
    if (boardMode === 'custom') {
      const homeMap = new Map(repos.map((r) => [r.full_name, r]));
      const extraMap = new Map(customRepoObjects.map((r) => [r.full_name, r]));

      if (boardCustomWorkflows.length === 0 && boardCustomRepos.length > 0) {
        const items: Array<{ repo: GitHubRepo; workflow?: import('@/types/types').GitHubWorkflow }> = [];
        for (const fn of boardCustomRepos) {
          const repo = homeMap.get(fn) ?? extraMap.get(fn);
          if (repo) items.push({ repo });
        }
        return items;
      }

      const items: Array<{ repo: GitHubRepo; workflow?: import('@/types/types').GitHubWorkflow }> = [];
      const seen = new Set<string>();
      for (const w of boardCustomWorkflows) {
        const repo = homeMap.get(w.repoFullName) ?? extraMap.get(w.repoFullName);
        if (!repo) continue;

        const dedupKey = `${w.repoFullName}#${w.workflowId}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        items.push({
          repo,
          workflow: {
            id: w.workflowId,
            name: w.workflowName,
            path: w.workflowPath,
          } as import('@/types/types').GitHubWorkflow,
        });
      }
      return items;
    }

    const sortedRepos = [...repos].sort((a, b) => {
      const dateA = new Date(a.pushed_at || 0).getTime();
      const dateB = new Date(b.pushed_at || 0).getTime();
      return dateB - dateA;
    });
    return sortedRepos.slice(0, boardSmartCount).map((r) => ({ repo: r }));
  }, [boardMode, boardCustomWorkflows, boardCustomRepos, boardSmartCount, repos, customRepoObjects]);

  useEffect(() => {
    try {
      const list = getCompileBoardCustomWorkflows();
      if (list.length === 0) return;
      const seen = new Set<string>();
      const deduped = list.filter((w) => {
        const key = `${w.repoFullName}#${w.workflowId}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (deduped.length !== list.length) {
        setCompileBoardCustomWorkflows(deduped);
        setBoardCustomWorkflows(deduped);
      }
    } catch { /* ignore */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lastRequestIdRef = useRef(0);
  const loadCompileStatus = useCallback(async (
    items: Array<{ repo: GitHubRepo; workflow?: import('@/types/types').GitHubWorkflow }>,
    opts: { silent?: boolean } = {},
  ) => {
    const currentReqId = ++lastRequestIdRef.current;

    const isSilent = opts.silent || compileStatus.length > 0;

    if (!getFeatureFlag(FEATURE_FLAGS.compileBoard)) {
      setCompileLoading(false);
      return;
    }
    if (!isSilent) setCompileLoading(true);

    type Item = { repo: GitHubRepo; workflow?: import('@/types/types').GitHubWorkflow; run: import('@/types/types').GitHubWorkflowRun | null };

    try {

      const byRepo = new Map<string, typeof items>();
      for (const it of items) {
        const k = it.repo?.full_name;
        if (!byRepo.has(k)) byRepo.set(k, []);
        byRepo.get(k)!.push(it);
      }
      const groups = [...byRepo.entries()];
      const collected: Item[] = [];

      await runWithConcurrency(
        groups,
        5,
        async ([fullName, group]) => {
          const [owner, name] = fullName.split('/');
          try {

            const res = await getWorkflowRuns(owner, name, { per_page: 50 }, { fresh: true });
            const runs = res.workflow_runs || [];
            const runsByWfId = new Map<number, import('@/types/types').GitHubWorkflowRun>();
            for (const r of runs) {
              if (!runsByWfId.has(r.workflow_id)) runsByWfId.set(r.workflow_id, r);
            }
            for (const it of group) {
              const run = it.workflow
                ? (runsByWfId.get(it.workflow.id) ?? null)
                : (runs[0] ?? null);
              collected.push({ repo: it.repo, workflow: it.workflow, run });
            }
          } catch {
            for (const it of group) {
              collected.push({ repo: it.repo, workflow: it.workflow, run: null });
            }
          }

        },
      );

      // 过期批次（已有更新的请求发起）直接丢弃，避免并发批次交叉覆盖造成逐条增换
      if (currentReqId !== lastRequestIdRef.current) return;
      const filtered = collected.filter((x): x is Item => !!x);
      // 静默刷新时本批结果为空（多为请求失败或暂无记录）则保留旧卡片，不用空列表覆盖
      if (isSilent && filtered.length === 0) return;
      setCompileStatus(filtered);
      try { pageCache.set(`dashboard:${user?.login}:compile`, filtered); } catch { /* ignore */ }
    } catch {
      if (!isSilent) setCompileStatus([]);
    } finally {
      if (!isSilent) setCompileLoading(false);
    }
  }, [compileStatus.length, user]);

  /**
   * 拉取首页主数据（仓库 / 活动 / 热力图 / 置顶 / 收藏数）。
   * silent=true 时不进入骨架态，保留现有界面，后台拉新后整体替换；
   * fresh=true 时绕过请求层内存缓存拿最新数据（用于下拉刷新）。
   */
  const fetchDashboard = useCallback(async (silent: boolean, fresh: boolean) => {
    if (!user) return;
    const cacheKey = `dashboard:${user?.login}`;

    const loadData = async (): Promise<{ repos: GitHubRepo[]; events: GitHubEvent[] }> => {
      if (!silent) setLoading(true);
      try {
        const reposResult = await getUserRepos({ sort: 'pushed', per_page: 6, type: 'owner' }, { fresh });
        const repos = reposResult.data;

        // 最近活动弃用 /users/events 公开事件流（新 push 常延迟或缺失），
        // 改为按各仓库最新提交聚合，与提交历史同源 commits 端点，保证时间及时跟进。
        const aggregated = await Promise.all(
          repos.map(async (repo): Promise<GitHubEvent | null> => {
            const [owner, name] = repo.full_name.split('/');
            if (!owner || !name) return null;
            const branch = repo.default_branch || 'main';
            try {
              const commitRes = await getCommits(owner, name, { per_page: 1 }, { fresh });
              const head = commitRes.data[0];
              if (!head) return null;
              return {
                id: `push:${repo.full_name}:${head.sha}`,
                type: 'PushEvent',
                actor: { login: repo.owner.login, avatar_url: '' },
                repo: { name: repo.full_name, url: repo.html_url },
                payload: {
                  ref: `refs/heads/${branch}`,
                  commits: [],
                  size: 0,
                  distinct_size: 0,
                  head: head.sha,
                },
                created_at: head.commit.committer.date || head.commit.author.date,
              };
            } catch {
              // 单仓库提交拉取失败：退回仓库 pushed_at 兜底，避免活动区缺条目。
              if (!repo.pushed_at) return null;
              return {
                id: `push:${repo.full_name}`,
                type: 'PushEvent',
                actor: { login: repo.owner.login, avatar_url: '' },
                repo: { name: repo.full_name, url: repo.html_url },
                payload: { ref: `refs/heads/${branch}`, commits: [], size: 0, distinct_size: 0 },
                created_at: repo.pushed_at,
              };
            }
          })
        );
        const events = aggregated
          .filter((e): e is GitHubEvent => e !== null)
          .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
          .slice(0, 15);
        setRepos(repos);
        setEvents(events);
        return { repos, events };
      } catch (err) {
        if (!silent) {
          toast.error(i18n.t('加载仪表盘数据失败'));
          console.error(err);
        }
        return { repos: [], events: [] };
      } finally {
        if (!silent) setLoading(false);
      }
    };

    const loadCalendar = async (): Promise<ContributionCalendar | null> => {
      if (!silent) setCalendarLoading(true);
      try {
        const cal = await gqlGetContributions(user?.login);
        setCalendar(cal);
        return cal;
      } catch {
        return null;
      } finally {
        if (!silent) setCalendarLoading(false);
      }
    };

    const loadPinned = async (): Promise<GQL_PinnedRepo[]> => {
      if (!silent) setPinnedLoading(true);
      try {
        const pinned = await gqlGetPinnedRepos(user?.login);
        setPinnedRepos(pinned);
        return pinned;
      } catch {
        return [];
      } finally {
        if (!silent) setPinnedLoading(false);
      }
    };

    const loadStarredCount = async (): Promise<number | null> => {
      try {
        const count = await getStarredCount();
        setStarredCount(count);
        return count;
      } catch {
        return null;
      }
    };

    const [{ repos, events }, calendar, pinnedRepos, starredCount] = await Promise.all([
      loadData(),
      loadCalendar(),
      loadPinned(),
      loadStarredCount(),
    ]);
    pageCache.set(cacheKey, { repos, events, calendar, pinnedRepos, starredCount });
    // 工作流状态由监听 repos 的独立 effect 负责刷新，这里不直接调用，
    // 避免 monitoredItems 随 repos 重算导致本回调身份变化、主加载 effect 重复触发。
  }, [user]);

  useEffect(() => {
    const handleOrderChange = () => setCardOrder(getDashboardCardOrder());
    const handleLimitsChange = () => { setRepoLimit(getDashboardRepoLimit()); setActivityLimit(getDashboardActivityLimit()); setFeedLimit(getDashboardFeedLimit()); };
    window.addEventListener('dashboard-limits-changed', handleLimitsChange);
    window.addEventListener('dashboard-order-changed', handleOrderChange);

    const unsub = subscribeFeatureFlags(() => {
      setCompileEnabled(getFeatureFlag(FEATURE_FLAGS.compileBoard));
      setShowStats(getFeatureFlag(FEATURE_FLAGS.dashboardStats));
      setShowPinned(getFeatureFlag(FEATURE_FLAGS.dashboardPinned));
      setShowRecentRepos(getFeatureFlag(FEATURE_FLAGS.dashboardRecentRepos));
      setShowRecentActivity(getFeatureFlag(FEATURE_FLAGS.dashboardRecentActivity));
      setShowHeatmap(getFeatureFlag(FEATURE_FLAGS.dashboardHeatmap));
    });
    return unsub;
  }, [compileStatus.length]);

  useEffect(() => {
    if (!compileEnabled || compileStatus.length === 0) return;

    const running = compileStatus.filter(({ run }) => run && run.status && run.status !== 'completed');
    if (running.length === 0) return;
    for (const item of running) {
      const run = item.run!;
      const [owner, repoName] = item.repo?.full_name.split('/');
      try {
        registerCompileWatch({
          owner,
          repo: repoName,
          runId: run.id,
          workflowId: item.workflow?.id ?? run.workflow_id,
          wfName: item.workflow?.name || run.name || item.repo.name,
          runNumber: run.run_number,
        });
      } catch { /* ignore */ }
    }
  }, [compileEnabled, compileStatus]);

  useEffect(() => {
    if (!user) return;

    const cacheKey = `dashboard:${user?.login}`;
    const compileKey = `${cacheKey}:compile`;

    // 缓存优先：有历史数据（即使已过期）先整屏渲染，后台静默拉新替换，
    // 避免骨架逐张替换造成的卡片依次冒出与布局跳动；无任何历史数据才走骨架流程。
    const stale = pageCache.getStale<{
      repos: GitHubRepo[];
      events: GitHubEvent[];
      calendar: ContributionCalendar | null;
      pinnedRepos: GQL_PinnedRepo[];
      starredCount: number | null;
    }>(cacheKey);

    if (stale?.data) {
      const d = stale.data;
      setRepos(d.repos);
      setEvents(d.events);
      setCalendar(d.calendar);
      setPinnedRepos(d.pinnedRepos);
      setStarredCount(d.starredCount);
      setLoading(false);
      setCalendarLoading(false);
      setPinnedLoading(false);

      const compileStale = pageCache.getStale<typeof compileStatus>(compileKey);
      if (compileStale?.data) setCompileStatus(compileStale.data);
      setCompileLoading(false);

      void refreshUser();
      // 有历史快照时先整屏渲染，后台静默拉最新（fresh 绕过请求层内存缓存）后整体替换，
      // 避免活动/仓库卡片停留在 30s 内存缓存的旧数据；不进骨架态、不清空页面。
      void fetchDashboard(true, true);
      return;
    }

    void fetchDashboard(false, false);
  }, [user, refreshUser, fetchDashboard]);

  useEffect(() => {
    if (!user) return;
    if (repos.length === 0) return;
    void loadCompileStatus(monitoredItems, { silent: true });
  }, [user, repos.length, monitoredItems, loadCompileStatus]);

  useEffect(() => {
    if (!compileLoading) return;
    const timer = setTimeout(() => setCompileLoading(false), 10000);
    return () => clearTimeout(timer);
  }, [compileLoading]);

  useEffect(() => {
    if (!compileEnabled) return;
    if (repos.length === 0) return;

    const activeRuns = compileStatusRef.current.filter(({ run }) =>
      run?.status && run.status !== 'completed'
    );

    const interval = activeRuns.length > 0 ? 8000 : 60000;

    const tick = async () => {
      if (document.visibilityState !== 'visible') return;

      await loadCompileStatus(monitoredItems, { silent: true });
    };

    const timer = setInterval(tick, interval);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void tick();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [compileEnabled, monitoredItems, loadCompileStatus]);

  useEffect(() => {
    const unsub = subscribeCompileBoardConfig(() => {
      setBoardMode(getCompileBoardMode());
      setBoardSmartCount(getCompileBoardSmartCount());
      setBoardCustomRepos(getCompileBoardCustomRepos());
      setBoardCustomWorkflows(getCompileBoardCustomWorkflows());

    });

    return unsub;
  }, []);

  useEffect(() => {
    const handler = () => {
      void loadCompileStatus(monitoredItems, { silent: true });
    };
    window.addEventListener('compile-board-refresh', handler);
    return () => window.removeEventListener('compile-board-refresh', handler);
  }, [monitoredItems, loadCompileStatus]);

  useEffect(() => {

    void loadCompileStatus(monitoredItems, { silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monitoredItems]);

  const getEventTargetPath = (event: GitHubEvent): string => {
    const repoName = event.repo.name;
    const p = event.payload as { number?: number };
    switch (event.type) {
      case 'PushEvent': {
        const head = (event.payload as { head?: string }).head;
        return head ? `/repos/${repoName}/commits/${head}` : `/repos/${repoName}/commits`;
      }
      case 'PullRequestEvent':
        return p.number ? `/repos/${repoName}/pulls/${p.number}` : `/repos/${repoName}/pulls`;
      case 'IssuesEvent':
      case 'IssueCommentEvent':
        return p.number ? `/repos/${repoName}/issues/${p.number}` : `/repos/${repoName}/issues`;
      case 'PullRequestReviewEvent':
      case 'PullRequestReviewCommentEvent':
        return `/repos/${repoName}/pulls`;
      default:
        return `/repos/${repoName}`;
    }
  };

  const getEventDescription = (event: GitHubEvent): string => {
    const repoName = event.repo.name;
    switch (event.type) {
      case 'PushEvent': {
        const payload = event.payload as {
          commits?: unknown[];
          size?: number;
          distinct_size?: number;
          ref?: string;
        };
        const count = payload.size || payload.distinct_size || payload.commits?.length || 0;
        const branch = (payload.ref || '').replace('refs/heads/', '');
        if (count > 0) {
          return branch
            ? `推送了 ${count} 个提交到 ${repoName} (${branch})`
            : `推送了 ${count} 个提交到 ${repoName}`;
        }
        return branch
          ? `更新了 ${repoName} (${branch})`
          : `更新了 ${repoName}`;
      }
      case 'CreateEvent': {
        const payload = event.payload as { ref_type?: string; ref?: string };
        return `在 ${repoName} 创建了 ${payload.ref_type} ${payload.ref || ''}`;
      }
      case 'IssuesEvent': {
        const payload = event.payload as { action?: string; issue?: { title?: string } };
        return `${payload.action === 'opened' ? i18n.t('创建了') : payload.action === 'closed' ? i18n.t('关闭了') : i18n.t('更新了')} Issue: ${payload.issue?.title || ''} (${repoName})`;
      }
      case 'PullRequestEvent': {
        const payload = event.payload as { action?: string; pull_request?: { title?: string } };
        return `${payload.action === 'opened' ? i18n.t('创建了') : payload.action === 'closed' ? i18n.t('关闭了') : i18n.t('更新了')} PR: ${payload.pull_request?.title || ''} (${repoName})`;
      }
      case 'WatchEvent':
        return `标星了 ${repoName}`;
      case 'ForkEvent':
        return `Fork 了 ${repoName}`;
      case 'IssueCommentEvent':
        return `评论了 ${repoName} 的 Issue`;
      case 'PullRequestReviewEvent':
        return `审查了 ${repoName} 的 Pull Request`;
      default:
        return `在 ${repoName} 有新活动`;
    }
  };

  const restoredRef = useRef(false);

  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;

    const mem = readHomeScroll();

    if (!mem.returning) {
      window.scrollTo(0, 0);
      clearHomeScroll();
      return;
    }

    let attempts = 0;
    let cancelled = false;
    let isUserScrolling = false;

    const handleTouch = () => { isUserScrolling = true; };
    window.addEventListener('touchstart', handleTouch, { passive: true });
    window.addEventListener('touchmove', handleTouch, { passive: true });

    const finish = () => {
      cancelled = true;
      window.removeEventListener('touchstart', handleTouch);
      window.removeEventListener('touchmove', handleTouch);
      clearHomeScroll();
    };

    const tryRestore = () => {
      if (cancelled) return;
      // 用户已手动滚动则不再自动恢复
      if (isUserScrolling || attempts > 150) { finish(); return; }

      const el = mem.anchorId ? document.getElementById(mem.anchorId) : null;
      if (el) {
        el.scrollIntoView({ behavior: 'instant', block: 'center' });
        finish();
        return;
      }
      if (mem.y > 0) {
        window.scrollTo(0, mem.y);
        const actual = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
        if (Math.abs(actual - mem.y) <= 2 || attempts >= 100) { finish(); return; }
      } else {
        finish();
        return;
      }
      attempts++;
      requestAnimationFrame(tryRestore);
    };
    requestAnimationFrame(tryRestore);

    return () => { cancelled = true; };
  }, [loading, compileStatus]);

  useEffect(() => {
    if (!compileEnabled) return;
    const bridge = (window as unknown as {
      AndroidBridge?: { syncMonitorConfig?: (json: string) => void };
    }).AndroidBridge;
    if (!bridge?.syncMonitorConfig) return;

    let token = '';
    try { token = localStorage.getItem('github_manager_token') || ''; } catch { /* ignore */ }
    if (!token) return;

    const repos = compileStatus
      .map((it) => {
        const wfId = it.workflow?.id || it.run?.workflow_id;
        if (!wfId) return null;
        return {
          fullName: it.repo?.full_name,
          workflowId: wfId,
          workflowName: it.workflow?.name || it.run?.name || it.repo.name,
        };
      })
      .filter((x): x is { fullName: string; workflowId: number; workflowName: string } => x !== null);

    if (repos.length === 0) return;

    let notifyEnabled = true;
    notifyEnabled = lsGet('notify_compile_done') !== 'false';

    let lastStatus: Record<string, string> = lsGetJSON<Record<string, string>>('gm_monitor_last_status', {});

    try {
      bridge.syncMonitorConfig(JSON.stringify({ notifyEnabled, token, repos, lastStatus }));
    } catch { /* ignore */ }
  }, [compileEnabled, compileStatus]);

  const prevCompileRef = useRef<Map<number, { status?: string; conclusion?: string }>>(new Map());

  useEffect(() => {
    const prev = prevCompileRef.current;
    const bridge = (window as unknown as {
      AndroidBridge?: {
        notifyCompileDone?: (t: string, b: string, u: string) => void;
      };
    }).AndroidBridge;

    let enabled = true;
    enabled = lsGet('notify_compile_done') !== 'false';

    for (const item of compileStatus) {
      if (!item.run) continue;
      const runId = item.run.id;
      const p = prev.get(runId);

      if (
        enabled &&
        bridge?.notifyCompileDone &&
        p &&
        p.status !== 'completed' &&
        item.run.status === 'completed'
      ) {
        const ok = item.run.conclusion === 'success';
        const repoName = item.repo?.full_name;
        const wfName = item.workflow?.name || item.run.name || item.repo.name;
        const title = `${ok ? '✅' : '❌'} ${wfName} 编译${ok ? '成功' : '失败'}`;
        const body = `${repoName} #${item.run.run_number}` + (ok ? '，点击查看' : '，点击排查');
        const deepLink = `githubmanager://repos/${repoName}/actions`;
        try {
          bridge.notifyCompileDone(title, body, deepLink);
        } catch { /* ignore */ }
      }

      prev.set(runId, {
        status: item.run.status ?? undefined,
        conclusion: item.run.conclusion ?? undefined,
      });
    }
  }, [compileStatus]);

  const handleRefresh = async () => {
    setFeedRefreshTrigger(prev => prev + 1);
    if (!user) return;

    try { await refreshUser(); } catch { /* ignore */ }

    // 保留现有界面，后台静默拉新后整体替换；fresh 绕过请求层内存缓存拿最新数据，
    // 不清空页面、不进骨架态，避免下拉刷新时卡片被清空后逐张重建。
    await fetchDashboard(true, true);

    if (compileEnabled) {
      try { await loadCompileStatus(monitoredItems, { silent: true }); } catch { /* ignore */ }
    }
  };

  if (!user) return null;

  return (
    <PullToRefresh onRefresh={handleRefresh}>
    <div className="p-4 md:p-6 space-y-6 max-w-6xl mx-auto">
      <div className="bg-card border border-border rounded-xl p-5">
        <div className="flex items-center gap-4">
          <Avatar className="w-16 h-16 shrink-0 ring-2 ring-border">
            <AvatarImage src={user.avatar_url} alt={user?.login} loading="lazy" />
            <AvatarFallback className="bg-secondary text-secondary-foreground text-xl font-bold">
              {user?.login.substring(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h1 className="text-lg font-bold text-foreground text-balance leading-tight">
                {user.name || user?.login}
              </h1>
              <span className="text-sm text-muted-foreground truncate">@{user?.login}</span>
            </div>
            {user.bio && (
              <p className="text-sm text-muted-foreground mt-1.5 text-pretty line-clamp-2">{user.bio}</p>
            )}
            <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2">
              {user.company && (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/60 shrink-0" />
                  {user.company}
                </span>
              )}
              {user.location && (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/60 shrink-0" />
                  {user.location}
                </span>
              )}
              {user.blog && (
                <a
                  href={user.blog.startsWith('http') ? user.blog : `https://${user.blog}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 text-xs text-accent hover:underline"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span className="truncate max-w-[140px]">{user.blog}</span>
                </a>
              )}
            </div>
          </div>
        </div>
        <div className="mt-4 pt-4 border-t border-border flex items-center justify-between gap-3">
          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            {user.twitter_username && (
              <span className="flex items-center gap-1">
                <span className="text-[10px] font-bold text-muted-foreground/80">𝕏</span>
                @{user.twitter_username}
              </span>
            )}
            <span>
              {i18n.t('加入于')}{new Date(user.created_at).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' })}
            </span>
          </div>
          <a
            href={user.html_url}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 inline-flex items-center gap-1.5 text-xs font-medium
                       border border-border rounded-lg px-3 h-8
                       bg-background hover:bg-secondary transition-colors text-foreground"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {i18n.t('GitHub 主页')}</a>
        </div>
      </div>

      <div className="space-y-4 md:space-y-6">
        {cardOrder.map(id => {
          if (id === 'stats' && showStats) return (
            <div key="stats" className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {[
                { label: i18n.t('公开仓库'), value: user.public_repos as number | null, icon: BookOpen, color: 'text-primary', to: '/repos' },
                { label: i18n.t('关注者'), value: user.followers as number | null, icon: Users, color: 'text-accent', to: '/follow-list/followers' },
                { label: i18n.t('正在关注'), value: user.following as number | null, icon: Eye, color: 'text-chart-3', to: '/follow-list/following' },
                { label: i18n.t('我的收藏'), value: starredCount, icon: Star, color: 'text-warning', to: '/starred' },
              ].map((stat) => {
                const Icon = stat.icon;
                return (
                  <button key={stat.label} type="button" className="text-left bg-card border border-border rounded-xl p-4 hover:border-primary/50 hover:bg-secondary/40 active:scale-[0.98] transition-all group" id={`anchor-stat-${stat.label}`} onClick={() => goHome(stat.to, `anchor-stat-${stat.label}`)}>
                    <div className="flex items-center gap-2 mb-2"><Icon className={`w-4 h-4 ${stat.color}`} /><span className="text-xs text-muted-foreground">{stat.label}</span></div>
                    {stat.value === null ? <p className="text-2xl font-bold text-transparent mt-1 select-none" aria-hidden="true">0</p> : <p className="text-2xl font-bold text-foreground">{formatNumber(stat.value)}</p>}
                    <p className="text-xs text-muted-foreground mt-1 transition-colors">{i18n.t('点击查看 →')}</p>
                  </button>
                );
              })}
            </div>
          );

          if (id === 'feed') return <StarredFeedCard key="feed" />;

          if (id === 'pinned' && showPinned && pinnedRepos.length > 0) return (
            <Card key="pinned" className="bg-card border-border">
              <CardHeader className="pb-3 flex flex-row items-center justify-between">
                <CardTitle className="text-base font-semibold text-foreground flex items-center gap-2">
                  <Pin className="w-4 h-4 text-primary" />{i18n.t('置顶仓库')}
                  <Badge variant="outline" className="text-xs border-border text-muted-foreground font-normal">GraphQL</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="divide-y divide-border">
                  {pinnedRepos.map((repo) => {

                    const r = repo as any;
                    const repoName = r.name;
                    const langName = r.primaryLanguage?.name || r.language;
                    const langColor = r.primaryLanguage?.color || (langName ? getLanguageColor(langName) : 'transparent');
                    const starCount = r.stargazerCount !== undefined ? r.stargazerCount : r.stargazers_count;
                    const repoDesc = r.shortDescriptionHTML ? r.shortDescriptionHTML.replace(/<[^>]*>?/gm, '') : r.description;

                    const ownerName = user?.login || '';

                    return (
                      <button
                        key={r.id || repoName}
                        type="button"
                        className="w-full px-4 py-3 hover:bg-secondary/50 transition-colors text-left"
                        onClick={() => goHome(`/repos/${ownerName}/${repoName}`)}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-accent truncate">
                                {repoName}
                              </span>
                              {r.isPrivate && <Badge variant="outline" className="text-xs border-border text-muted-foreground h-4 px-1 shrink-0">{i18n.t('私有')}</Badge>}
                            </div>
                            {repoDesc && <p className="text-xs text-muted-foreground mt-0.5 truncate text-pretty">{repoDesc}</p>}
                            <div className="flex items-center gap-3 mt-1">
                              {langName && (
                                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: langColor }} />
                                  {langName}
                                </span>
                              )}
                              {starCount !== undefined && (
                                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                                  <Star className="w-3 h-3" />
                                  {formatNumber(starCount)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          );

          if (id === 'compileBoard' && compileEnabled) return (
            <Card key="compileBoard" className="bg-card border-border">
              <CardHeader className="pb-3">
                <CardTitle className="text-base font-semibold text-foreground flex items-center gap-2">
                  <Workflow className="w-4 h-4 text-primary" />{i18n.t('工作流状态')}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {compileLoading || (loading && compileStatus.length === 0) ? (
                  <div className="p-4 space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-10 bg-muted" />)}</div>
                ) : compileStatus.filter(({ run }) => run).length === 0 ? (
                  <div className="py-8 text-center text-sm text-muted-foreground">{i18n.t('暂无编译记录')}</div>
                ) : (
                  <div className="divide-y divide-border">
                    {[...compileStatus].filter(({ run }) => run).sort((a, b) => {
                        const aRunning = a.run?.status === 'in_progress' || a.run?.status === 'queued';
                        const bRunning = b.run?.status === 'in_progress' || b.run?.status === 'queued';

                        if (aRunning && !bRunning) return -1;
                        if (!aRunning && bRunning) return 1;

                        const timeDiff = new Date(b.run?.created_at || 0).getTime() - new Date(a.run?.created_at || 0).getTime();
                        if (timeDiff !== 0) return timeDiff;
                        return (b.run?.id || 0) - (a.run?.id || 0);
                      }).slice(0, 6).map(({ repo, run }, idx) => {
                        const isRunning = ['queued', 'in_progress', 'waiting', 'requested', 'pending'].includes(run?.status || '');
                        const isSuccess = run?.conclusion === 'success';
                        const isFailed = ['failure', 'timed_out', 'action_required'].includes(run?.conclusion || '');
                        const isCancelled = ['cancelled', 'stale'].includes(run?.conclusion || '');
                        const isSkipped = ['skipped', 'neutral'].includes(run?.conclusion || '');

                        const durationStr = fmtDuration(run?.run_started_at || run?.created_at, run?.status === 'completed' ? run?.updated_at : null);

                        return (
                          <div
                          id={`anchor-${repo.full_name}`}
                          key={`${repo.id}-${run?.id ?? idx}`}
                          className="w-full px-4 py-3 hover:bg-secondary/50 transition-colors text-left block cursor-pointer"
                          onClick={() => goHome(`/repos/${repo?.full_name}/actions`, `anchor-${repo.full_name}`)}
                        >

                            <div className="flex items-center gap-2 mb-1">
                              <div className="w-5 h-5 flex items-center justify-center shrink-0">
                                {isRunning ? (
                                  <Loader2 className="w-4 h-4 text-warning animate-spin" />
                                ) : isSuccess ? (
                                  <button
                                    type="button"
                                    className="flex items-center justify-center p-0 hover:opacity-80 transition-opacity"
                                    title="编译成功，点击下载产物"
                                    onClick={(e) => { e.stopPropagation(); goHome(`/repos/${repo?.full_name}/artifacts`); }}
                                  >
                                    <Package className="w-4 h-4 text-success" />
                                  </button>
                                ) : isFailed ? (
                                  <XCircle className="w-4 h-4 text-destructive" />
                                ) : isCancelled ? (
                                  <Ban className="w-4 h-4 text-muted-foreground" />
                                ) : isSkipped ? (
                                  <MinusCircle className="w-4 h-4 text-muted-foreground" />
                                ) : (
                                  <CheckCircle2 className="w-4 h-4 text-success" />
                                )}
                              </div>
                              <span className="text-sm font-semibold text-foreground truncate">{repo.name}</span>
                              <span className="text-xs text-muted-foreground ml-auto shrink-0">
                                {formatRelativeTime(run?.created_at || new Date().toISOString())}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-2 mt-1">
                              <div className="flex items-center gap-1.5 text-sm text-muted-foreground min-w-0">
                                <div className="w-4 flex items-center justify-center shrink-0">
                                  <div className="w-2 h-2 rounded-full bg-primary" />
                                </div>
                                <span className="truncate">{run?.name}</span>
                              </div>
                              {durationStr && (
                                  <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 tabular-nums transition-colors ${
                                    isRunning
                                      ? 'text-warning bg-warning/10 font-medium'
                                      : 'text-muted-foreground bg-secondary'
                                  }`}>
                                    {durationStr}
                                  </span>
                                )}
                            </div>
                          </div>
                        );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          );

          if (id === 'recentRepos' && showRecentRepos) return (
            <Card key="recentRepos" className="bg-card border-border h-full flex flex-col">
              <CardHeader className="flex flex-row items-center justify-between pb-3">
                <CardTitle className="text-base font-semibold text-foreground">{i18n.t('最近仓库')}</CardTitle>
                <Button variant="ghost" size="sm" className="text-accent hover:bg-secondary text-xs h-7" onClick={() => goHome('/repos')}>{i18n.t('查看全部')}</Button>
              </CardHeader>
              <CardContent className="flex-1 p-0">
                {loading ? (
                  <div className="px-4 pb-4 space-y-3">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-16 bg-muted rounded-md" />)}</div>
                ) : repos.length === 0 ? (
                  <div className="px-4 pb-4 text-center text-muted-foreground text-sm py-8">{i18n.t('暂无仓库')}</div>
                ) : (
                  <div className="divide-y divide-border">
                    {repos.slice(0, repoLimit).map((repo) => (
                      <button id={`anchor-repo-${repo.full_name}`} key={repo.id} type="button" className="w-full px-4 py-3 hover:bg-secondary/50 transition-colors text-left" onClick={() => goHome(`/repos/${repo?.full_name}`, `anchor-repo-${repo.full_name}`)}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-accent truncate">
                                {user && repo.owner && repo.owner?.login?.toLowerCase() !== user?.login?.toLowerCase() && (
                                  <><span className="text-muted-foreground font-normal">{repo.owner?.login}</span><span className="text-muted-foreground font-normal mx-1">/</span></>
                                )}
                                {repo.name}
                              </span>
                              {repo.private && <Badge variant="outline" className="text-xs border-border text-muted-foreground h-4 px-1">{i18n.t('私有')}</Badge>}
                            </div>
                            {repo.description && <p className="text-xs text-muted-foreground mt-0.5 truncate text-pretty">{repo.description}</p>}
                            <div className="flex items-center gap-3 mt-1">
                              {repo.language && <span className="flex items-center gap-1 text-xs text-muted-foreground"><span className="w-2 h-2 rounded-full" style={{ backgroundColor: getLanguageColor(repo.language) }} />{repo.language}</span>}
                              <span className="flex items-center gap-1 text-xs text-muted-foreground"><Star className="w-3 h-3" />{formatNumber(repo.stargazers_count)}</span>
                            </div>
                          </div>
                          <span className="text-xs text-muted-foreground shrink-0 flex items-center gap-1"><Clock className="w-3 h-3" />{formatRelativeTime(repo.pushed_at)}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          );

          if (id === 'recentActivity' && showRecentActivity) return (
            <Card key="recentActivity" className="bg-card border-border h-full flex flex-col">
              <CardHeader className="pb-3">
                <CardTitle className="text-base font-semibold text-foreground flex items-center gap-2">
                  <Activity className="w-4 h-4 text-primary" />{i18n.t('最近活动')}</CardTitle>
              </CardHeader>
              <CardContent className="flex-1 p-0 overflow-y-auto max-h-[400px]">
                {loading ? (
                  <div className="px-4 pb-4 space-y-3">{[1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-10 bg-muted rounded-md" />)}</div>
                ) : events.length === 0 ? (
                  <div className="px-4 pb-4 text-center text-muted-foreground text-sm py-8">{i18n.t('暂无活动记录')}</div>
                ) : (
                  <div className="pb-4 space-y-0">
                    {events.slice(0, activityLimit).map((event, index) => (
                      <button id={`anchor-event-${event.id}`} key={event.id} type="button" onClick={() => goHome(getEventTargetPath(event), `anchor-event-${event.id}`)} className="w-full flex gap-3 py-3 px-4 border-b border-border last:border-0 text-left hover:bg-secondary/30 transition-colors">
                        <div className="w-1 shrink-0 relative">
                          <div className={`w-2 h-2 rounded-full bg-primary mt-1 -ml-0.5 ${index === 0 ? 'ring-2 ring-primary/20' : ''}`} />
                          {index < events.length - 1 && <div className="absolute top-3 left-0.5 w-px h-full bg-border" />}
                        </div>
                        <div className="flex-1 min-w-0">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs text-foreground text-pretty flex-1">{getEventDescription(event)}</p>
        <div className="flex items-center gap-1 text-xs text-muted-foreground shrink-0 mt-[2px]">
          <Clock className="w-3 h-3" />
          {formatRelativeTime(event.created_at)}
        </div>
      </div>
    </div>
                      </button>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          );

          if (id === 'heatmap' && showHeatmap) return (
            <Card key="heatmap" className="bg-card border-border">
              <CardContent className="p-4 md:p-6">
                <ContributionHeatmap calendar={calendar} loading={calendarLoading} />
              </CardContent>
            </Card>
          );

          return null;
        })}
      </div>
        </div>
  </PullToRefresh>
  );
}
