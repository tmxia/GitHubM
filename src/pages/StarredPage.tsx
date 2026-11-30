
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { lsGet, lsSet, ssGet, ssSet, ssRemove } from '@/lib/storage';
import { useNavigate } from 'react-router-dom';
import {
  Star,
  GitFork,
  Clock,
  Search,
  RefreshCw,
  Globe,
  Lock,
  ChevronRight,
  Bookmark,
  SortAsc,

  Loader2,} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  getStarredRepos,
  getRepo,
  unstarRepo,
  formatRelativeTime,
  formatNumber,
  getLanguageColor,
  clearApiCache,
} from '@/services/github';
import type { GitHubRepo } from '@/types/types';
import { toast } from 'sonner';
import { pageCache } from '@/lib/page-cache';
import { useAuth } from '@/contexts/AuthContext';
import { prefetchRepoDetail } from '@/lib/repoPrefetch';
import { saveListScroll, clearListScroll, readListScroll } from '@/lib/scrollRestore';
import i18n from "@/i18n";
import PullToRefresh from '@/components/common/PullToRefresh';
import { withLoading } from '@/lib/loading';

type SortKey = 'updated' | 'created' | 'stars' | 'name';

const STARRED_SORT_KEY = 'starred_sort_pref';

function loadSortPref(): SortKey {
  const v = lsGet(STARRED_SORT_KEY);
  if (v === 'updated' || v === 'created' || v === 'stars' || v === 'name') return v;
  return 'created';
}

function saveSortPref(v: SortKey): void {
  lsSet(STARRED_SORT_KEY, v);
}

function sortRepos(repos: GitHubRepo[], sort: SortKey): GitHubRepo[] {
  if (sort === 'created') return repos;
  if (sort === 'updated') return repos;
  return [...repos].sort((a, b) => {
    switch (sort) {
      case 'stars': return b.stargazers_count - a.stargazers_count;
      case 'name': return a.name.localeCompare(b.name);
      default: return 0;
    }
  });
}

export default function StarredPage() {
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();
  const [sort, setSort] = useState<SortKey>(() => loadSortPref());
  const cacheKey = `starred:p1:${sort}`;
  const SCROLL_KEY = `starred:scroll:${sort}`;

  // 挂载前同步读缓存：从详情返回时缓存命中，首帧即渲染真实列表，避免先闪骨架再异步回填
  const returning = ssGet('starred_is_returning') === '1';
  const [bootCache] = useState(() =>
    pageCache.get<{ repos: GitHubRepo[]; hasMore: boolean; page?: number }>(cacheKey, { allowExpired: returning }),
  );
  const [repos, setRepos] = useState<GitHubRepo[]>(bootCache?.repos ?? []);
  const [loading, setLoading] = useState(bootCache == null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(bootCache?.hasMore ?? false);
  const [page, setPage] = useState(bootCache?.page ?? 1);
  const [search, setSearch] = useState('');
  const [unstarring, setUnstarring] = useState<number | null>(null);

  const loadStarred = useCallback(async (p = 1, append = false, force = false) => {
    if (force) { clearApiCache(); pageCache.invalidate('starred:'); }
    // 首页非强制刷新：先命中缓存直接回填，避免命中时先置 loading 再复位造成抖动
    if (p === 1 && !append && !force) {
      const ret = ssGet('starred_is_returning') === '1';
      const cached = pageCache.get<{ repos: GitHubRepo[]; hasMore: boolean; page?: number }>(cacheKey, { allowExpired: ret });
      if (cached) {
        setRepos(cached.repos);
        setHasMore(cached.hasMore);
        setPage(cached.page ?? 1);
        setLoading(false);
        return;
      }
    }

    if (p === 1) setLoading(true);
    else setLoadingMore(true);

    try {
      const apiSort = (sort === 'updated' ? 'updated' : 'created') as 'created' | 'updated';
      const data = await withLoading(() => getStarredRepos({ per_page: 100, page: p, sort: apiSort }, { fresh: force }));
      const merged = append ? [...repos, ...data] : data;
      setRepos(merged);
      setHasMore(data.length === 100);
      setPage(p);
      pageCache.set(cacheKey, {
        repos: merged,
        hasMore: data.length === 100,
        page: p,
      });
    } catch {
      toast.error(i18n.t('加载收藏列表失败'));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [sort]);

  useEffect(() => { loadStarred(1); }, [loadStarred]);

  const restoredRef = useRef(false);
  useEffect(() => {
    if (loading || repos.length === 0 || restoredRef.current) return;
    restoredRef.current = true;

    const isReturning = ssGet('starred_is_returning') === '1';

    if (!isReturning) {

      window.scrollTo(0, 0);
      clearListScroll(SCROLL_KEY);
      return;
    }

    ssRemove('starred_is_returning');
    const y = readListScroll(SCROLL_KEY);
    if (y <= 0) return;
    let attempts = 0;
    const tryScroll = () => {
      window.scrollTo(0, y);
      document.documentElement.scrollTop = y;
      document.body.scrollTop = y;
      const actual = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
      if (Math.abs(actual - y) <= 2 || attempts >= 120) {
        clearListScroll(SCROLL_KEY);
      } else {
        attempts++;
        setTimeout(tryScroll, 30);
      }
    };
    // 等两帧布局回流后首次尝试，避免首帧高度不足被钳制；未到位再按 30ms 重试兜底
    let frames = 0;
    const rafRestore = () => {
      frames++;
      if (frames >= 2) tryScroll();
      else requestAnimationFrame(rafRestore);
    };
    requestAnimationFrame(rafRestore);
  }, [loading, repos.length]);

  const handleUnstar = async (repo: GitHubRepo) => {
    const [owner, name] = repo.full_name.split('/');
    setUnstarring(repo.id);
    try {
      await unstarRepo(owner, name);
      setRepos((prev) => {
        const updated = prev.filter((r) => r.id !== repo.id);
        pageCache.set(cacheKey, { repos: updated, hasMore: hasMore, page });
        return updated;
      });
      toast.success(`已取消收藏 ${repo.full_name}`);
    } catch {
      toast.error(i18n.t('取消收藏失败'));
    } finally {
      setUnstarring(null);
    }
  };

  const filtered = useMemo(
    () => sortRepos(
      repos.filter((r) => {
        if (!search.trim()) return true;
        const q = search.toLowerCase();
        return (
          r.full_name.toLowerCase().includes(q) ||
          (r.description || '').toLowerCase().includes(q) ||
          (r.language || '').toLowerCase().includes(q)
        );
      }),
      sort
    ),
    [repos, search, sort],
  );

  return (
    <PullToRefresh onRefresh={() => loadStarred(1, false, true)}>
    <div className="p-4 md:p-6 space-y-4 max-w-4xl mx-auto">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <button type="button" className="hover:text-accent transition-colors" onClick={() => navigate('/')}>
          {i18n.t('首页')}</button>
        <ChevronRight className="w-3 h-3" />
        <span className="text-foreground">{i18n.t('我的收藏')}</span>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
          <Star className="w-5 h-5 text-primary fill-primary/30" />
          {i18n.t('我的收藏')}{!loading && (
            <Badge variant="outline" className="text-xs border-border text-muted-foreground font-normal">
              {repos.length}{hasMore ? '+' : ''} {i18n.t('个')}</Badge>
          )}
        </h1>

      </div>

      <div className="flex gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={i18n.t('搜索收藏的仓库…')}
            className="pl-9 h-9 bg-secondary border-border text-foreground placeholder:text-muted-foreground text-sm"
          />
        </div>
        <Select
          value={sort}
          onValueChange={(v) => {
            const newSort = v as SortKey;
            setSort(newSort);
            saveSortPref(newSort);
          }}
        >
          <SelectTrigger className="w-36 h-9 bg-secondary border-border text-foreground text-sm">
            <SortAsc className="w-3.5 h-3.5 mr-1.5 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="bg-popover border-border">
            <SelectItem value="updated">{i18n.t('最近推送')}</SelectItem>
            <SelectItem value="created">{i18n.t('收藏时间')}</SelectItem>
            <SelectItem value="stars">{i18n.t('Star 数')}</SelectItem>
            <SelectItem value="name">{i18n.t('名称')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="bg-card border border-border rounded-lg overflow-hidden">
        {loading ? (
          <div className="divide-y divide-border">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="p-4 flex items-start gap-3">
                <div className="flex-1 min-w-0 space-y-2">
                  <Skeleton className="h-4 w-1/3 bg-muted" />
                  <Skeleton className="h-3 w-2/3 bg-muted" />
                  <Skeleton className="h-3 w-1/4 bg-muted" />
                </div>
                <Skeleton className="w-8 h-8 rounded-md bg-muted shrink-0" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center">
            <Bookmark className="w-12 h-12 text-muted-foreground mx-auto mb-3" />
            <p className="text-foreground font-medium">
              {search.trim() ? i18n.t('没有匹配的收藏仓库') : i18n.t('还没有收藏任何仓库')}
            </p>
            <p className="text-sm text-muted-foreground mt-1 text-pretty max-w-xs mx-auto">
              {search.trim()
                ? i18n.t('换个关键词试试')
                : i18n.t('去搜索或浏览仓库，点击 Star 按钮即可收藏')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {filtered.map((repo) => {
              const [repoOwner] = repo.full_name.split('/');
              return (
                <div
                  key={repo.id}
                  className="p-4 hover:bg-secondary/30 transition-colors group"
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      className="flex-1 min-w-0 text-left"
                      onTouchStart={() => {
                        const [o, n] = repo.full_name.split('/');
                        const isOwner = !!(currentUser && o.toLowerCase() === currentUser.login.toLowerCase());
                        prefetchRepoDetail(o, n, isOwner);
                      }}
                      onClick={() => {
                        ssSet('starred_is_returning', '1');
                        saveListScroll(SCROLL_KEY);
                        navigate(`/repos/${repo.full_name}`, { state: { fromList: '/starred' } });
                      }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {repo.private
  ? <Lock className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
  : (
    <Avatar className="w-4 h-4 shrink-0 rounded-sm">
      <AvatarImage src={repo.owner?.avatar_url} alt={repoOwner} className="object-cover" />
      <AvatarFallback className="text-[10px] bg-secondary">
        {repoOwner?.slice(0, 1).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  )
}
                        <span className="text-sm font-semibold text-accent group-hover:underline truncate min-w-0 flex-1">
                          <span className="text-muted-foreground font-normal">{repoOwner}</span>
                          <span className="text-muted-foreground font-normal mx-1">/</span>
                          {repo.name}
                        </span>
                        {repo.fork && (
                          <Badge variant="outline" className="text-xs border-border text-muted-foreground h-4 px-1 shrink-0">Fork</Badge>
                        )}
                      </div>

                      {repo.description && (
                        <p className="text-xs text-muted-foreground mt-1 line-clamp-2 text-pretty">
                          {repo.description}
                        </p>
                      )}

                      <div className="flex items-center gap-3 mt-2 flex-wrap">
                        {repo.language && (
                          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: getLanguageColor(repo.language) }}
                            />
                            {repo.language}
                          </span>
                        )}
                        <span className="flex items-center gap-1 text-xs text-muted-foreground">
                          <Star className="w-3 h-3" />
                          {formatNumber(repo.stargazers_count)}
                        </span>
                        <span className="flex items-center gap-1 text-xs text-muted-foreground">
                          <GitFork className="w-3 h-3" />
                          {formatNumber(repo.forks_count)}
                        </span>
                        <span className="flex items-center gap-1 text-xs text-muted-foreground">
                          <Clock className="w-3 h-3" />
                          {formatRelativeTime(repo.pushed_at)}
                        </span>
                        {repo.topics && repo.topics.length > 0 && (
                          <div className="flex items-center gap-1 flex-wrap">
                            {repo.topics.slice(0, 3).map((topic) => (
                              <span
                                key={topic}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigate(`/search?q=${encodeURIComponent(topic)}`);
                                }}
                                className="text-xs bg-accent/10 text-accent border border-accent/20 px-1.5 py-0.5 rounded cursor-pointer hover:bg-accent/20 transition-colors"
                              >
                                {topic}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </button>

                    <Button
                      variant="ghost"
                      size="icon"
                      className="shrink-0 w-8 h-8 text-warning hover:bg-warning/10 hover:text-warning"
                      disabled={unstarring === repo.id}
                      onClick={() => handleUnstar(repo)}
                      title={i18n.t('取消收藏')}
                    >
                      {unstarring === repo.id
                        ? <Loader2 className="w-4 h-4 animate-spin" />
                        : <Star className="w-4 h-4 fill-warning" />
                      }
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {hasMore && !loading && (
        <Button
          variant="ghost"
          className="w-full border border-border text-muted-foreground hover:bg-secondary"
          disabled={loadingMore}
          onClick={() => loadStarred(page + 1, true)}
        >
          {loadingMore ? <><RefreshCw className="w-3.5 h-3.5 mr-1.5 animate-spin" />{i18n.t('加载中…')}</> : i18n.t('加载更多')}
        </Button>
      )}
    </div>
    </PullToRefresh>
  );
}
