

import { useState, useEffect, useCallback, useRef } from 'react';
import { useNowTick } from '@/hooks/use-now-tick';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useRepoPermissions } from '@/hooks/use-repo-permissions';
import {
  Clock,
  ChevronRight,
  GitCommit,
  ExternalLink,
  GitBranch,
  Undo2,
  RotateCcw,
  Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import PullToRefresh from '@/components/common/PullToRefresh';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { getCommits, getAllBranches, getRepo, formatRelativeTime, revertCommit, rollbackBranchToCommit } from '@/services/github';
import { openExternalUrl } from '@/lib/open-external';
import type { GitHubCommit, GitHubBranch } from '@/types/types';
import { UserLink } from '@/components/common/UserLink';
import { toast } from 'sonner';
import { pageCache } from '@/lib/page-cache';
import { ssGet, ssSet, ssRemove } from '@/lib/storage';
import { saveListScroll, clearListScroll } from '@/lib/scrollRestore';
import { useListScrollRestore } from '@/lib/useListScrollRestore';
import i18n from "@/i18n";

export default function CommitsPage() {
  const { owner, repo } = useParams<{ owner: string; repo: string }>();
  const { canPush } = useRepoPermissions(owner, repo);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const branchParam = searchParams.get('branch') || '';
  const pathFilter = searchParams.get('path') || '';
  const [commits, setCommits] = useState<GitHubCommit[]>([]);
  const [branches, setBranches] = useState<GitHubBranch[]>([]);
  const [defaultBranch, setDefaultBranch] = useState('');
  const [selectedBranch, setSelectedBranch] = useState('');
  const [loading, setLoading] = useState(true);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [page, setPage] = useState(1);
  const [actionCommit, setActionCommit] = useState<GitHubCommit | null>(null);
  const [actionKind, setActionKind] = useState<'revert' | 'rollback' | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  // 相对时间定时重算，避免停留在进入页面那一刻的文案。
  useNowTick();

  const COMMITS_SCROLL_KEY = `commits:scroll:${owner}/${repo}:${selectedBranch}:${pathFilter}`;
  const COMMITS_RETURNING_KEY = 'commits_is_returning';
  // 离开时记录已加载到第几页：返回时按此回补深页，避免只重建第 1 页导致高度不足、位置被钳在底部
  const COMMITS_PAGES_KEY = `commits:pages:${owner}/${repo}:${selectedBranch}:${pathFilter}`;
  const pageRef = useRef(1);

  useEffect(() => {
    if (!owner || !repo) return;
    let cancelled = false;
    Promise.all([getRepo(owner, repo), getAllBranches(owner, repo)])
      .then(([repoInfo, allBranches]) => {
        if (cancelled) return;
        const preferredBranch = repoInfo.default_branch || allBranches[0]?.name || '';
        const ordered = [...allBranches].sort((a, b) => {
          if (a.name === preferredBranch) return -1;
          if (b.name === preferredBranch) return 1;
          return 0;
        });
        setBranches(ordered);
        setDefaultBranch(preferredBranch);
      })
      .catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [owner, repo]);

  useEffect(() => {
    if (branches.length === 0) return;
    const preferred = branchParam && branches.some((branch) => branch.name === branchParam)
      ? branchParam
      : defaultBranch || branches[0]?.name || '';
    setSelectedBranch(preferred);
  }, [branchParam, branches, defaultBranch]);

  const loadCommits = useCallback(async (pageNum = 1, append = false, force = false): Promise<number> => {
    if (!owner || !repo || !selectedBranch) return 0;
    if (pageNum === 1) setLoading(true);

    const cacheKey = `commits:${owner}/${repo}:${selectedBranch}:${pathFilter}:p1`;
    if (pageNum === 1 && !append && !force) {
      const cached = pageCache.get<{ commits: GitHubCommit[]; hasNextPage: boolean }>(cacheKey);
      if (cached) {
        setCommits(cached.commits);
        setHasNextPage(cached.hasNextPage);
        setPage(1);
        pageRef.current = 1;
        setLoading(false);
        return cached.commits.length;
      }
    }

    try {
      const result = await getCommits(owner, repo, {
        sha: selectedBranch,
        per_page: 30,
        page: pageNum,
      });
      if (append) {
        setCommits((prev) => [...prev, ...result.data]);
      } else {
        setCommits(result.data);
        pageCache.set(cacheKey, { commits: result.data, hasNextPage: result.hasNextPage });
      }
      setHasNextPage(result.hasNextPage);
      setPage(pageNum);
      pageRef.current = pageNum;
      return result.data.length;
    } catch (err) {
      toast.error(i18n.t('加载提交历史失败'));
      console.error(err);
      return 0;
    } finally {
      setLoading(false);
    }
  }, [owner, repo, selectedBranch, pathFilter]);

  useEffect(() => {
    if (selectedBranch) loadCommits(1);
  }, [loadCommits, selectedBranch]);

  // 返回前先按离开时的页数把深页补回来，让文档高度够到目标位置再定位
  const backfillForRestore = useCallback(async (y: number) => {
    const target = parseInt(ssGet(COMMITS_PAGES_KEY) || '0', 10);
    if (!Number.isFinite(target) || target <= 1) return;

    let guard = 0;
    const nextFrame = () => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));

    while (pageRef.current < target && guard < 20) {
      if (document.documentElement.scrollHeight >= y + window.innerHeight) return;
      const loaded = await loadCommits(pageRef.current + 1, true);
      guard++;
      if (!loaded) return; // 服务端已无更多提交，补到尽头即止
      await nextFrame();   // 等一帧让新行进入布局，再判断高度
    }
  }, [loadCommits, COMMITS_PAGES_KEY]);

  useListScrollRestore({
    ready: !loading && commits.length > 0,
    returningKey: COMMITS_RETURNING_KEY,
    scrollKey: COMMITS_SCROLL_KEY,
    deps: [loading, commits.length],
    onBeforeRestore: backfillForRestore,
  });

  const handleViewCommit = (sha: string) => {
    if (!owner || !repo) return;
    ssSet(COMMITS_RETURNING_KEY, '1');
    ssSet(COMMITS_PAGES_KEY, String(pageRef.current));
    saveListScroll(COMMITS_SCROLL_KEY);
    navigate(`/repos/${owner}/${repo}/commits/${sha}`);
  };

  const handleConfirmAction = async () => {
    if (!owner || !repo || !actionCommit || !actionKind || !selectedBranch) return;
    setActionBusy(true);
    try {
      if (actionKind === 'revert') {
        const result = await revertCommit(owner, repo, selectedBranch, actionCommit.sha);
        toast.success(`已创建撤销提交 ${result.sha.substring(0, 7)}`);
      } else {
        await rollbackBranchToCommit(owner, repo, selectedBranch, actionCommit.sha);
        toast.success(`分支 ${selectedBranch} 已回滚到 ${actionCommit.sha.substring(0, 7)}`);
      }
      setActionCommit(null);
      setActionKind(null);
      await loadCommits(1, false, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : i18n.t('操作失败'));
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <PullToRefresh onRefresh={async () => { await loadCommits(1, false, true); }}>
      <div className="p-4 md:p-6 space-y-4 max-w-4xl mx-auto">

      <div className="flex items-center gap-2 text-sm text-muted-foreground flex-wrap">
        <button type="button" className="hover:text-accent" onClick={() => navigate('/repos')}>{i18n.t('仓库')}</button>
        <ChevronRight className="w-3 h-3" />
        <button type="button" className="hover:text-accent" onClick={() => navigate(`/repos/${owner}/${repo}`)}>{owner}/{repo}</button>
        <ChevronRight className="w-3 h-3" />
        <span className="text-foreground">{i18n.t('提交历史')}</span>
      </div>

      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
            <GitCommit className="w-5 h-5 text-primary" />
            {i18n.t('提交历史')}</h1>
          {pathFilter && (
            <p className="text-xs text-muted-foreground font-mono mt-1 break-all">{pathFilter}</p>
          )}
        </div>
        <Select
          value={selectedBranch}
          onValueChange={(value) => {
            setSelectedBranch(value);
            window.scrollTo(0, 0);
            clearListScroll(COMMITS_SCROLL_KEY);
            const next = new URLSearchParams(searchParams);
            next.set('branch', value);
            setSearchParams(next, { replace: true });
          }}
        >
          <SelectTrigger className="bg-secondary border-border text-foreground w-40 h-9">
            <GitBranch className="w-3.5 h-3.5 mr-1.5 text-muted-foreground" />
            <SelectValue placeholder={i18n.t('选择分支')} />
          </SelectTrigger>
          <SelectContent className="bg-popover border-border max-h-48">
            {branches.map((branch) => (
              <SelectItem key={branch.name} value={branch.name} className="text-foreground font-mono text-sm">
                {branch.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        {loading ? (
          <>
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="bg-card border border-border rounded-xl overflow-hidden">
                <div className="px-4 pt-3 pb-2.5 flex items-start gap-3">
                  <Skeleton className="w-8 h-8 rounded-full bg-muted shrink-0" />
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <Skeleton className="h-5 w-2/3 bg-muted" />
                    <Skeleton className="h-4 w-1/3 bg-muted" />
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1 px-3 py-2 border-t border-border/60 bg-secondary/20">
                  <Skeleton className="h-8 w-16 bg-muted" />
                </div>
              </div>
            ))}
          </>
        ) : commits.length === 0 ? (
          <div className="bg-card border border-border rounded-xl py-16 text-center text-muted-foreground">
            {i18n.t('暂无提交记录')}
          </div>
        ) : (
          commits.map((commit) => (
            <div
              key={commit.sha}
              className="bg-card border border-border rounded-xl overflow-hidden group"
            >
              <div className="px-4 pt-3 pb-2.5 min-w-0">
                <div className="flex items-start gap-3">
                  {commit.author ? (
                    <UserLink login={commit.author.login} className="shrink-0">
                      <Avatar className="w-8 h-8 shrink-0">
                        <AvatarImage src={commit.author.avatar_url} />
                        <AvatarFallback className="bg-secondary text-xs">
                          {commit.commit.author.name.substring(0, 1)}
                        </AvatarFallback>
                      </Avatar>
                    </UserLink>
                  ) : (
                    <Avatar className="w-8 h-8 shrink-0">
                      <AvatarFallback className="bg-secondary text-xs">
                        {commit.commit.author.name.substring(0, 1)}
                      </AvatarFallback>
                    </Avatar>
                  )}
                  <div className="flex-1 min-w-0">
                    <button
                      type="button"
                      className="text-sm font-medium text-foreground group-hover:text-accent transition-colors text-left line-clamp-2 text-balance w-full"
                      onClick={(e) => { e.stopPropagation(); e.preventDefault(); handleViewCommit(commit.sha); }}
                    >
                      {commit.commit.message.split('\n')[0]}
                    </button>
                    <div className="flex items-center gap-3 mt-1 flex-wrap">
                      {commit.author ? (
                        <UserLink login={commit.author.login} className="text-xs text-muted-foreground">
                          {commit.commit.author.name}
                        </UserLink>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {commit.commit.author.name}
                        </span>
                      )}
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock className="w-3 h-3" />
                        {formatRelativeTime(commit.commit.author.date)}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {commit.sha.substring(0, 7)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-end gap-1 px-3 py-2 border-t border-border bg-secondary/20">
                <Button
                  variant="ghost" size="sm"
                  className="h-8 px-2 text-xs gap-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
                  title={i18n.t('查看提交详情')}
                  onClick={(e) => { e.stopPropagation(); e.preventDefault(); handleViewCommit(commit.sha); }}
                >
                  <GitCommit className="w-3.5 h-3.5" />{i18n.t('详情')}
                </Button>

                {canPush && (
                  <>
                    <Button
                      variant="ghost" size="sm"
                      className="h-8 px-2 text-xs gap-1.5 text-muted-foreground hover:bg-secondary hover:text-primary"
                      title={i18n.t('撤销提交（创建反向提交）')}
                      onClick={(e) => { e.stopPropagation(); e.preventDefault(); setActionCommit(commit); setActionKind('revert'); }}
                    >
                      <Undo2 className="w-3.5 h-3.5" />{i18n.t('撤销')}
                    </Button>
                    <Button
                      variant="ghost" size="sm"
                      className="h-8 px-2 text-xs gap-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      title={i18n.t('回滚分支到此提交（会移动分支）')}
                      onClick={(e) => { e.stopPropagation(); e.preventDefault(); setActionCommit(commit); setActionKind('rollback'); }}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />{i18n.t('回滚')}
                    </Button>
                  </>
                )}
                <Button
                  variant="ghost" size="sm"
                  className="h-8 px-2 text-xs gap-1.5 text-muted-foreground hover:bg-secondary hover:text-primary"
                  title={i18n.t('在 GitHub 打开')}
                  onClick={(e) => {
                    e.stopPropagation();
                    openExternalUrl(commit.html_url);
                  }}
                >
                  <ExternalLink className="w-3.5 h-3.5" />{i18n.t('打开')}
                </Button>
              </div>
            </div>
          ))
        )}
      </div>

      {hasNextPage && !loading && (
        <div className="text-center">
          <Button
            variant="outline"
            className="border-border hover:bg-secondary"
            onClick={() => loadCommits(page + 1, true)}
          >
            {i18n.t('加载更多')}</Button>
        </div>
      )}

      <AlertDialog open={!!actionCommit && !!actionKind} onOpenChange={(open) => { if (!open && !actionBusy) { setActionCommit(null); setActionKind(null); } }}>
        <AlertDialogContent className="bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground">
              {actionKind === 'revert' ? i18n.t('撤销这个提交？') : i18n.t('回滚分支到这个提交？')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground space-y-2">
              <span className="block font-mono text-xs break-all">{actionCommit?.sha}</span>
              <span className="block">{actionCommit?.commit.message.split('\n')[0]}</span>
              <span className="block text-xs">
                {actionKind === 'revert'
                  ? i18n.t('将创建一个新的反向提交，保留提交历史。')
                  : i18n.t('会强制移动分支指针并丢失此提交之后的提交，操作不可撤销。')}
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={actionBusy}>{i18n.t('取消')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={actionBusy}
              className={actionKind === 'rollback' ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : ''}
              onClick={(e) => { e.preventDefault(); void handleConfirmAction(); }}
            >
              {actionBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : actionKind === 'revert' ? i18n.t('确认撤销') : i18n.t('确认回滚')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
    </PullToRefresh>
  );
}

