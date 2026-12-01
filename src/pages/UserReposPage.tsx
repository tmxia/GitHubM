import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  ChevronRight, Globe, Lock, Star, GitFork, Clock, BookOpen,
  AlertCircle, Users, RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  getReposByLogin, getUserByLogin, formatRelativeTime, formatNumber, getLanguageColor,
  checkIsFollowing, followUser, unfollowUser,
} from '@/services/github';
import type { GitHubRepo, GitHubUser } from '@/types/types';
import { ssGet, ssSet, ssRemove } from '@/lib/storage';
import { saveListScroll, clearListScroll, readListScroll } from '@/lib/scrollRestore';
import { pageCache } from '@/lib/page-cache';
import i18n from '@/i18n';
import PullToRefresh from '@/components/common/PullToRefresh';

interface UserReposCache {
  repos: GitHubRepo[];
  hasMore: boolean;
  page?: number;
  user: GitHubUser | null;
  isFollowing: boolean;
}

export default function UserReposPage() {
  const { login } = useParams<{ login: string }>();
  const navigate = useNavigate();
  const USER_REPOS_SCROLL_KEY = `user-repos:scroll:${login}`;
  const USER_REPOS_RETURNING_KEY = 'user_repos_is_returning';
  const cacheKey = `user-repos:${login}`;
  const restoredRef = useRef(false);

  const returning = ssGet(USER_REPOS_RETURNING_KEY) === '1';
  // 从详情页返回时，首帧直接读缓存快照填充，避免先亮骨架再被真实卡片替换造成跳闪
  const [bootCache] = useState<UserReposCache | null>(() =>
    pageCache.get<UserReposCache>(cacheKey, { allowExpired: returning }),
  );

  const [user, setUser] = useState<GitHubUser | null>(bootCache?.user ?? null);
  const [repos, setRepos] = useState<GitHubRepo[]>(bootCache?.repos ?? []);
  const [loading, setLoading] = useState(bootCache == null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(bootCache?.hasMore ?? false);
  const [page, setPage] = useState(bootCache?.page ?? 1);
  const [error, setError] = useState('');
  const [isFollowing, setIsFollowing] = useState(bootCache?.isFollowing ?? false);
  const [followingLoading, setFollowingLoading] = useState(false);
  const reposRef = useRef<GitHubRepo[]>(bootCache?.repos ?? []);

  const loadUser = useCallback(async () => {
    if (!login) return;
    try {
      const u = await getUserByLogin(login);
      setUser(u);
      const following = await checkIsFollowing(login);
      setIsFollowing(following);
      pageCache.set(cacheKey, {
        ...(pageCache.get<UserReposCache>(cacheKey) ?? {}),
        user: u,
        isFollowing: following,
      });
    } catch {
    }
  }, [login, cacheKey]);

  const loadRepos = useCallback(async (p = 1, append = false, force = false) => {
    if (!login) return;
    if (force) pageCache.invalidate(`user-repos:${login}:`);
    if (p === 1) setLoading(true);
    else setLoadingMore(true);
    setError('');

    const ret = ssGet(USER_REPOS_RETURNING_KEY) === '1';
    if (p === 1 && !append && !force) {
      const cached = pageCache.get<UserReposCache>(cacheKey, { allowExpired: ret });
      if (cached) {
        reposRef.current = cached.repos;
        setRepos(cached.repos);
        setHasMore(cached.hasMore);
        setPage(cached.page ?? 1);
        setUser((prev) => prev ?? cached.user);
        setIsFollowing((prev) => prev || cached.isFollowing);
        setLoading(false);
        return;
      }
    }

    try {
      const res = await getReposByLogin(login, { per_page: 100, page: p });
      const merged = append ? [...reposRef.current, ...res.data] : res.data;
      reposRef.current = merged;
      setRepos(merged);
      setHasMore(res.hasNextPage);
      setPage(p);
      pageCache.set(cacheKey, {
        ...(pageCache.get<UserReposCache>(cacheKey) ?? {}),
        repos: merged,
        hasMore: res.hasNextPage,
        page: p,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : i18n.t('加载失败'));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [login, cacheKey]);

  const handleToggleFollow = async () => {
    if (!login || followingLoading) return;
    setFollowingLoading(true);
    try {
      if (isFollowing) {
        await unfollowUser(login);
        setIsFollowing(false);
      } else {
        await followUser(login);
        setIsFollowing(true);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setFollowingLoading(false);
    }
  };

  useEffect(() => {
    loadUser();
    loadRepos(1);
  }, [loadUser, loadRepos]);

  useEffect(() => {
    if (loading || repos.length === 0 || restoredRef.current) return;
    restoredRef.current = true;

    const isReturning = ssGet(USER_REPOS_RETURNING_KEY) === '1';
    if (!isReturning) {
      window.scrollTo(0, 0);
      clearListScroll(USER_REPOS_SCROLL_KEY);
      return;
    }

    ssRemove(USER_REPOS_RETURNING_KEY);
    const y = readListScroll(USER_REPOS_SCROLL_KEY);
    if (y <= 0) return;
    let attempts = 0;
    const tryScroll = () => {
      window.scrollTo(0, y);
      document.documentElement.scrollTop = y;
      document.body.scrollTop = y;
      const actual = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
      if (Math.abs(actual - y) <= 2 || attempts >= 120) {
        clearListScroll(USER_REPOS_SCROLL_KEY);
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
  }, [loading, repos.length, USER_REPOS_SCROLL_KEY]);

  return (
    <PullToRefresh onRefresh={async () => { await Promise.all([loadUser(), loadRepos(1, false, true)]); }}>
    <div className="p-4 md:p-6 space-y-4 max-w-3xl mx-auto">
      <div className="flex items-center gap-2 text-sm text-muted-foreground flex-wrap">
        <button type="button" className="hover:text-accent" onClick={() => navigate('/')}>{i18n.t('首页')}</button>
        <ChevronRight className="w-3 h-3" />
        <span className="text-foreground">@{login}</span>
        <ChevronRight className="w-3 h-3" />
        <span className="text-foreground">{i18n.t('公开仓库')}</span>
      </div>

      {user && (
        <div className="bg-card border border-border rounded-lg overflow-hidden">
          <div className="p-4 flex items-start gap-4">
            <Avatar className="w-16 h-16 shrink-0">
              <AvatarImage src={user.avatar_url} alt={user.login} loading="lazy" />
              <AvatarFallback className="bg-primary/20 text-primary text-lg font-bold">
                {user.login.substring(0, 2).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0 space-y-1">
              <div>
                <p className="text-base font-bold text-foreground">{user.name || user.login}</p>
                <p className="text-sm text-muted-foreground">@{user.login}</p>
              </div>
              {user.bio && <p className="text-sm text-muted-foreground text-pretty">{user.bio}</p>}
              <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                {user.company && <span>{user.company}</span>}
                {user.location && <span>📍 {user.location}</span>}
                <span className="flex items-center gap-1">
                  <Users className="w-3 h-3" />{formatNumber(user.followers)} {i18n.t('关注者')}
                </span>
                <span>{i18n.t('公开仓库')}: {formatNumber(user.public_repos)}</span>
              </div>
            </div>
            <div className="flex flex-col gap-2 shrink-0">
              <Button
                variant={isFollowing ? "outline" : "default"}
                size="sm"
                className="h-8 min-w-[70px]"
                onClick={handleToggleFollow}
                disabled={followingLoading}
              >
                {followingLoading ? <RefreshCw className="w-4 h-4 animate-spin" /> : (isFollowing ? i18n.t('已关注') : i18n.t('关注'))}
              </Button>
              <a
                href={user.html_url}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 inline-flex items-center justify-center text-xs font-medium border border-border rounded-lg px-3 h-8 bg-background hover:bg-secondary transition-colors text-foreground whitespace-nowrap"
              >
                {i18n.t('GitHub 主页')}
              </a>
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-primary" />
          {i18n.t('公开仓库')}
          {!loading && (
            <Badge variant="outline" className="text-xs border-border text-muted-foreground font-normal">
              {repos.length}{hasMore ? '+' : ''}
            </Badge>
          )}
        </h1>
      </div>

      {loading ? (
        <div className="bg-card border border-border rounded-lg divide-y divide-border">
          {[1,2,3,4,5].map(i => (
            <div key={i} className="p-4">
              <Skeleton className="h-5 w-48 bg-muted mb-2" />
              <Skeleton className="h-4 w-full bg-muted mb-2" />
              <Skeleton className="h-4 w-32 bg-muted" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="text-center py-12 text-destructive border border-border rounded-lg bg-card">
          <AlertCircle className="w-10 h-10 mx-auto mb-3" />
          <p>{error}</p>
          <Button variant="ghost" size="sm" className="mt-3 border border-border text-muted-foreground hover:bg-secondary h-9" onClick={() => loadRepos(1, false, true)}>
            {i18n.t('重试')}
          </Button>
        </div>
      ) : repos.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground border border-border rounded-lg bg-card">
          <BookOpen className="w-10 h-10 mx-auto mb-3 opacity-40" />
          <p className="text-sm">{i18n.t('该用户暂无公开仓库')}</p>
        </div>
      ) : (
        <div className="bg-card border border-border rounded-lg divide-y divide-border overflow-hidden">
          {repos.map((repo) => (
            <button
              key={repo.id}
              type="button"
              className="w-full p-4 hover:bg-secondary/50 transition-colors text-left group"
              onClick={() => {
                ssSet(USER_REPOS_RETURNING_KEY, '1');
                saveListScroll(USER_REPOS_SCROLL_KEY);
                navigate(`/repos/${repo.full_name}`);
              }}
            >
              <div className="flex items-center gap-2 flex-wrap">
                {repo.private
                  ? <Lock className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  : <Globe className="w-3.5 h-3.5 text-muted-foreground shrink-0" />}
                <span className="text-sm font-semibold text-accent group-hover:underline truncate">{repo.name}</span>
                {repo.fork && <Badge variant="outline" className="text-xs border-border text-muted-foreground h-4 px-1">Fork</Badge>}
                {repo.archived && <Badge variant="outline" className="text-xs border-border text-muted-foreground h-4 px-1">{i18n.t('已归档')}</Badge>}
              </div>
              {repo.description && (
                <p className="text-xs text-muted-foreground mt-1 line-clamp-2 text-pretty">{repo.description}</p>
              )}
              <div className="flex items-center gap-3 mt-2 text-xs text-muted-foreground flex-wrap">
                {repo.language && (
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: getLanguageColor(repo.language) }} />
                    {repo.language}
                  </span>
                )}
                {repo.stargazers_count > 0 && <span className="flex items-center gap-1"><Star className="w-3 h-3" />{formatNumber(repo.stargazers_count)}</span>}
                {repo.forks_count > 0 && <span className="flex items-center gap-1"><GitFork className="w-3 h-3" />{formatNumber(repo.forks_count)}</span>}
                <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{formatRelativeTime(repo.pushed_at)}</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {hasMore && !loading && (
        <Button
          variant="ghost"
          className="w-full border border-border text-muted-foreground hover:bg-secondary"
          disabled={loadingMore}
          onClick={() => loadRepos(page + 1, true)}
        >
          {loadingMore ? <><RefreshCw className="w-3.5 h-3.5 mr-1.5 animate-spin" />{i18n.t('加载中…')}</> : i18n.t('加载更多')}
        </Button>
      )}
    </div>
    </PullToRefresh>
  );
}
