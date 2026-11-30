
import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  Info,
  Copy,
  Check,
  Shield,
  Zap,
  Key,
  Star,
  GitFork,
  AlertCircle,
  AlertTriangle,
  GitPullRequest,
  GitBranch,
  Users,
  Code,
  Clock,
  Globe,
  Lock,
  ExternalLink,
  Plus,
  ChevronRight,
  Tag,
  Upload,
  Package,
  Settings,
  Loader2,
  Play,
  MessageCircle,
  BookOpen,
  LayoutGrid,
  Network,
  Pencil,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  getRepo,
  getOpenPullRequestCount,
  getReadme,
  getFileContent,
  getCommits,
  checkStarred,
  starRepo,
  unstarRepo,
  forkRepo,
  getRepoLanguages,
  searchIssues,
  formatRelativeTime,
  formatNumber,
  getLanguageColor,
  updateRepo,
  updateFileContent,
  createFileContent,
} from '@/services/github';
import type { GitHubRepo, GitHubCommit } from '@/types/types';
import MarkdownRenderer from '@/components/common/MarkdownRenderer';
import { toast } from 'sonner';
import { decodeBase64Content } from '@/lib/utils';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/contexts/AuthContext';
import { setCurrentRepo } from '@/lib/repo-tracker';
import { pageCache } from '@/lib/page-cache';
import i18n from "@/i18n";

import PullToRefresh from '@/components/common/PullToRefresh';

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export default function RepoDetailPage() {
  const location = useLocation();

  const [refreshKey, setRefreshKey] = useState(0);

  const { owner, repo: repoName } = useParams<{ owner: string; repo: string }>();

  useEffect(() => {
    const handleUpdate = () => {

      const cacheKey = `repodetail:v2:${owner}/${repoName}`;
      pageCache.delete(cacheKey);
      setRefreshKey(prev => prev + 1);
    };
    window.addEventListener('repo-data-updated', handleUpdate);
    return () => window.removeEventListener('repo-data-updated', handleUpdate);
  }, [owner, repoName, location.key]);

  useEffect(() => {
    if (owner && repoName) {
      setCurrentRepo(`${owner}/${repoName}`);
    }
  }, [owner, repoName, location.key, refreshKey]);
  const navigate = useNavigate();
  const fromStarred = location.state?.fromList === '/starred';
  const backToList = () => {
    if (fromStarred) navigate(-1);
    else navigate('/repos');
  };
  const { user: currentUser } = useAuth();

  // 挂载前同步读详情缓存：从产物/子页面返回命中时首帧即渲染真实标题，避免先闪骨架再切换
  const [bootDetail] = useState(() => {
    if (!owner || !repoName) return null;
    return pageCache.get<{
      repo: GitHubRepo;
      languages: Record<string, number>;
      readme: string;
      commits: GitHubCommit[];
      starred: boolean;
    }>(`repodetail:v2:${owner}/${repoName}`);
  });
  const [repo, setRepo] = useState<GitHubRepo | null>(bootDetail?.repo ?? null);
  const [readme, setReadme] = useState<string>(bootDetail?.readme ?? '');
  const [commits, setCommits] = useState<GitHubCommit[]>(bootDetail?.commits ?? []);
  const [languages, setLanguages] = useState<Record<string, number>>(bootDetail?.languages ?? {});
  const [starred, setStarred] = useState(!!bootDetail?.starred);
  const [openIssueCount, setOpenIssueCount] = useState<number | null>(null);
  const [openPulls, setOpenPulls] = useState<{ repository: string; count: number } | null>(null);
  const [loading, setLoading] = useState(bootDetail == null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [starring, setStarring] = useState(false);
  const [forking, setForking] = useState(false);
  const [forkConfirmOpen, setForkConfirmOpen] = useState(false);
  const [repoInfoOpen, setRepoInfoOpen] = useState(false);
  const [readmeDialogOpen, setReadmeDialogOpen] = useState(false);
  const [readmeDraft, setReadmeDraft] = useState('');
  const [readmeSha, setReadmeSha] = useState('');
  const [savingReadme, setSavingReadme] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isOwner = !!(currentUser && owner && currentUser.login.toLowerCase() === owner.toLowerCase());
  const canAdmin = isOwner || !!repo?.permissions?.admin;
  const canPush  = canAdmin || !!repo?.permissions?.push;

  useEffect(() => {
    if (!owner || !repoName) return;
    const controller = new AbortController();
    void getOpenPullRequestCount(owner, repoName, controller.signal).then(count => {
      if (!controller.signal.aborted) setOpenPulls({ repository: `${owner}/${repoName}`, count });
    }).catch(() => { /* PR 计数不可用时导航仍可用 */ });
    return () => controller.abort();
  }, [owner, repoName]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopy = async (text: string, key: string, failMsg?: string) => {
    const ok = await safeCopy(text);
    if (!ok) {
      toast.error(i18n.t(failMsg ?? '复制失败'));
      return;
    }
    setCopiedKey(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedKey(null);
    }, 1500);
  };

    useEffect(() => {
    if (!owner || !repoName) return;

    let cancelled = false;
    const cacheKey = `repodetail:v2:${owner}/${repoName}`;

    // 1) 缓存预热：命中则直接回填秒开，不重复发请求（下拉刷新可强制拉取最新）
    const cached = pageCache.get<{
      repo: GitHubRepo;
      languages: Record<string, number>;
      readme: string;
      commits: GitHubCommit[];
      starred: boolean;
    }>(cacheKey);
    if (cached?.repo) {
      setRepo(cached.repo);
      setLanguages(cached.languages ?? {});
      setReadme(typeof cached.readme === 'string' ? cached.readme : '');
      setCommits(Array.isArray(cached.commits) ? cached.commits : []);
      setStarred(!!cached.starred);
      setOpenIssueCount(null);
      setLoading(false);
      setMetaLoading(false);
      return;
    }

    setLoading(true);
    setMetaLoading(true);
    setRepo(null);
    setReadme('');
    setCommits([]);
    setLanguages({});
    setStarred(false);
    setOpenIssueCount(null);

    // 2) 核心信息先行：getRepo 回来即渲染页面骨架，不被 README / 提交 / 语言等次要数据拖住
    (async () => {
      let repoData: GitHubRepo;
      try {
        repoData = await getRepo(owner, repoName, { fresh: true });
      } catch (err) {
        if (cancelled) return;
        toast.error(i18n.t('加载仓库信息失败'));
        console.error(err);
        setLoading(false);
        setMetaLoading(false);
        return;
      }
      if (cancelled) return;
      setRepo(repoData);
      setLoading(false);

      // 3) 次要数据并行拉取，各自失败静默降级，互不牵连、不阻塞首屏
      const [langRes, readmeRes, commitsRes, starredVal, issueRes] = await Promise.all([
        getRepoLanguages(owner, repoName, { fresh: true }).catch(() => null),
        getReadme(owner, repoName, undefined, { fresh: true }).catch(() => null),
        getCommits(owner, repoName, { per_page: 10 }, { fresh: true })
          .catch(() => ({ data: [] as GitHubCommit[], hasNextPage: false })),
        isOwner ? Promise.resolve(false) : checkStarred(owner, repoName).catch(() => false),
        searchIssues(`repo:${owner}/${repoName} is:issue state:open`, { per_page: 1 }).catch(() => null),
      ]);
      if (cancelled) return;

      const languages = langRes ?? {};
      const readme = readmeRes?.content ? decodeBase64Content(readmeRes.content) : '';
      const commits = commitsRes?.data ?? [];
      const starred = starredVal;
      const openIssueCount = issueRes ? issueRes.total_count : null;

      setLanguages(languages);
      setReadme(readme);
      setCommits(commits);
      setStarred(starred);
      setOpenIssueCount(openIssueCount);
      setMetaLoading(false);

      pageCache.set(cacheKey, { repo: repoData, languages, readme, commits, starred });
    })();

    return () => {
      cancelled = true;
    };
  }, [owner, repoName, location.key, refreshKey]);

  const handleStar = async () => {
    if (!owner || !repoName) return;
    setStarring(true);
    try {
      const cacheKey = `repodetail:v2:${owner}/${repoName}`;
      if (starred) {
        await unstarRepo(owner, repoName);
        setStarred(false);
        setRepo((prev) => {
          const updated = prev ? { ...prev, stargazers_count: prev.stargazers_count - 1 } : prev;
          if (updated) pageCache.set(cacheKey, { repo: updated, languages, readme, commits, starred: false });
          return updated;
        });
        toast.success(i18n.t('已取消收藏'));
      } else {
        await starRepo(owner, repoName);
        setStarred(true);
        setRepo((prev) => {
          const updated = prev ? { ...prev, stargazers_count: prev.stargazers_count + 1 } : prev;
          if (updated) pageCache.set(cacheKey, { repo: updated, languages, readme, commits, starred: true });
          return updated;
        });
        toast.success(i18n.t('已收藏仓库'));
      }
    } catch {
      toast.error(i18n.t('操作失败'));
    } finally {
      setStarring(false);
    }
  };

  const handleFork = async () => {
    if (!owner || !repoName) return;
    setForking(true);
    try {
      const forked = await forkRepo(owner, repoName);
      toast.success(`Fork 成功！新仓库：${forked.full_name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : i18n.t('Fork 失败'));
    } finally {
      setForking(false);
    }
  };

  const confirmFork = async () => {
    setForkConfirmOpen(false);
    await handleFork();
  };

  const openReadmeEdit = async () => {
    if (!owner || !repoName) return;
    try {
      const data = (await getReadme(owner, repoName)) as unknown as {
        content?: string;
        sha?: string;
      };
      const decoded = data?.content ? decodeBase64Content(data.content) : '';
      setReadmeDraft(decoded);
      setReadmeSha((data as any)?.sha || '');
      setReadmeDialogOpen(true);
    } catch (e) {
      toast.error('读取 README 失败');
    }
  };

  const saveReadme = async () => {
    if (!owner || !repoName) return;
    setSavingReadme(true);
    try {

      let latestSha = readmeSha;
      try {
        const data = await getFileContent(owner, repoName, 'README.md');
        latestSha = (data as any)?.sha || '';
      } catch (e) {
        // 如果文件不存在，忽略错误
      }

      const payload = {
        message: 'Update README.md',
        content: encodeBase64Utf8(readmeDraft),
      };

      if (latestSha) {
        await updateFileContent(owner, repoName, 'README.md', { ...payload, sha: latestSha });
      } else {
        await createFileContent(owner, repoName, 'README.md', payload);
      }

      setReadmeSha(latestSha);
      toast.success('README 已保存');
      setReadme(readmeDraft);
      setReadmeDialogOpen(false);

      const cacheKey = `repodetail:v2:${owner}/${repoName}`;
      const cached = pageCache.get<any>(cacheKey);
      if (cached) {
        pageCache.set(cacheKey, { ...cached, readme: readmeDraft });
      }
    } catch (e) {
      toast.error('保存失败：' + (e instanceof Error ? e.message : '未知错误'));
    } finally {
      setSavingReadme(false);
    }
  };

  const totalBytes = Object.values(languages).reduce((a, b) => a + b, 0);
  const langEntries = Object.entries(languages).sort(([, a], [, b]) => b - a).slice(0, 6);

  if (loading) {
  return (

      <div className="p-4 md:p-6 space-y-4 max-w-5xl mx-auto">
        {/* 面包屑 */}
        <Skeleton className="h-4 w-32 bg-muted" />
        {/* 标题行 */}
        <Skeleton className="h-7 w-2/3 bg-muted" />
        {/* 操作按钮行（右对齐图标钮） */}
        <div className="flex items-center justify-end gap-1.5">
          <Skeleton className="h-8 w-8 bg-muted" />
          <Skeleton className="h-8 w-8 bg-muted" />
          <Skeleton className="h-8 w-8 bg-muted" />
        </div>
        {/* 收藏 / Fork 统计行 */}
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-8 w-28 bg-muted" />
          <Skeleton className="h-8 w-28 bg-muted" />
        </div>
        {/* 入口卡片网格：复刻真实两列布局与卡片高度，避免骨架→整页重排 */}
        <div className="grid grid-cols-2 gap-3">
          {Array.from({ length: 13 }).map((_, i) => (
            <Skeleton key={i} className="h-12 bg-muted" />
          ))}
        </div>
        {/* Tabs 行 */}
        <Skeleton className="h-9 w-44 bg-muted" />
      </div>

    );
  }

  if (!repo) {
    return (
      <div className="p-6 text-center">
        <AlertCircle className="w-12 h-12 text-destructive mx-auto mb-3" />
        <p className="text-foreground font-medium">{i18n.t('仓库不存在或无权访问')}</p>
        <Button
          variant="outline"
          className="mt-4 border-border hover:bg-secondary"
          onClick={backToList}
        >
          {i18n.t(fromStarred ? '返回我的收藏' : '返回仓库列表')}</Button>
      </div>
    );
  }

  const handleRefresh = async () => {
    if (!owner || !repoName) return;
    const cacheKey = `repodetail:v2:${owner}/${repoName}`;
    try {
      const [repoData, langData, readmeData, commitsResult, starredVal, issueCountResult] = await Promise.all([
        getRepo(owner, repoName, { fresh: true }),
        getRepoLanguages(owner, repoName, { fresh: true }).catch(() => ({})),
        getReadme(owner, repoName, undefined, { fresh: true }).catch(() => null),
        getCommits(owner, repoName, { per_page: 10 }, { fresh: true }).catch(() => ({ data: [], hasNextPage: false })),
        isOwner ? Promise.resolve(false) : checkStarred(owner, repoName).catch(() => false),
        searchIssues(`repo:${owner}/${repoName} is:issue state:open`, { per_page: 1 }).catch(() => null),
      ]);

      const languages = langData ?? {};
      const decoded = readmeData?.content ? decodeBase64Content(readmeData.content) : '';
      const commits = commitsResult.data;
      setRepo(repoData);
      setLanguages(languages);
      setStarred(starredVal);
      setOpenIssueCount(issueCountResult ? issueCountResult.total_count : null);
      setReadme(decoded);
      setCommits(commits);
      pageCache.set(cacheKey, { repo: repoData, languages, readme: decoded, commits, starred: starredVal });
      // 刷新成功，静默更新不弹提示
    } catch (err) {
      toast.error(i18n.t('刷新失败'));
    }
  };

  return (
    <PullToRefresh onRefresh={handleRefresh}>
    <div className="p-4 md:p-6 space-y-4 max-w-5xl mx-auto">
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <button
            type="button"
            className="hover:text-accent transition-colors"
            onClick={backToList}
          >
            {i18n.t(fromStarred ? '我的收藏' : '仓库')}</button>
          <ChevronRight className="w-3 h-3" />
          <span className="text-foreground truncate">{repo.full_name}</span>
        </div>
        <div className="flex flex-col gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-foreground text-balance">{repo.full_name}</h1>
              {!isOwner && (
                <button
                  type="button"
                  onClick={() => navigate(`/users/${repo.owner.login}/repos`)}
                  className="text-xs text-muted-foreground hover:text-accent hover:underline flex items-center gap-1 transition-colors"
                >
                  {i18n.t('查看')}{repo.owner.login}{i18n.t('的其他仓库')} →
                </button>
              )}
              <Badge variant="outline" className="border-border text-muted-foreground text-xs">
                {repo.private ? <><Lock className="w-3 h-3 mr-1" />{i18n.t('私有')}</> : <><Globe className="w-3 h-3 mr-1" />{i18n.t('公开')}</>}
              </Badge>
              {repo.archived && (
                <Badge variant="outline" className="border-warning text-warning text-xs">{i18n.t('已归档')}</Badge>
              )}
              {isOwner && (
                <Badge
                  variant="outline"
                  className="border-border text-muted-foreground text-xs cursor-pointer hover:bg-secondary/50 transition-colors"
                  onClick={() => setRepoInfoOpen(true)}
                  title={i18n.t('查看仓库详细信息')}
                >
                  {i18n.t('我的仓库')}
                </Badge>
              )}
            </div>
            {repo.description && (
              <p className="text-sm text-muted-foreground mt-1 text-pretty">{repo.description}</p>
            )}

            {repo.topics && repo.topics.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 mt-2">
                {repo.topics.map((topic) => (
                  <Badge
                    key={topic}
                    variant="outline"
                    className="border-accent/40 text-accent bg-accent/10 text-xs cursor-pointer hover:bg-accent/20 transition-colors"
                    onClick={() => navigate(`/search?q=${encodeURIComponent(topic)}`)}
                  >
                    {topic}
                  </Badge>
                ))}
              </div>
            )}

            {repo.fork && (repo.parent || repo.source) && (
              <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                <GitFork className="w-3 h-3 shrink-0" />
                {i18n.t('Fork 自')}
                <button
                  type="button"
                  onClick={() => navigate(`/repos/${(repo.parent || repo.source)!.full_name}`)}
                  className="text-primary hover:underline font-mono"
                >
                  {(repo.parent || repo.source)!.full_name}
                </button>
              </p>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0 justify-end">
            <Button
              asChild
              variant="ghost"
              size="icon"
              className="w-8 h-8 text-muted-foreground hover:bg-secondary"
            >
              <a href={repo.html_url} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="w-4 h-4" />
              </a>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="w-8 h-8 text-muted-foreground hover:bg-secondary"
              onClick={(e) => { e.currentTarget.blur(); void handleCopy(repo.html_url, 'link', '复制链接失败'); }}
            >
              {copiedKey === 'link'
                ? <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                : <Copy className="w-4 h-4" />}
            </Button>

            {canAdmin && (
              <Button
                variant="ghost"
                size="icon"
                className="w-8 h-8 text-muted-foreground hover:bg-secondary"
                onClick={() => navigate(`/repos/${owner}/${repoName}/deploy-keys`)}
              >
                <Key className="w-4 h-4" />
              </Button>
            )}

            {canAdmin && (
              <Button
                variant="ghost"
                size="icon"
                className="w-8 h-8 text-muted-foreground hover:bg-secondary"
                onClick={() => navigate(`/repos/${owner}/${repoName}/secrets-variables`)}
              >
                <Shield className="w-4 h-4" />
              </Button>
            )}
            {canAdmin && (
              <Button
                variant="ghost"
                size="icon"
                className="w-8 h-8 text-muted-foreground hover:bg-secondary"
                onClick={() => navigate(`/repos/${owner}/${repoName}/actions-settings`)}
              >
                <Zap className="w-4 h-4" />
              </Button>
            )}
            {canAdmin && (
              <Button variant="ghost" size="icon" className="w-8 h-8 text-muted-foreground hover:bg-secondary" onClick={() => navigate(`/repos/${owner}/${repoName}/settings`)}>
                <Settings className="w-4 h-4" />
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!isOwner && (
          <>
            <Button
              variant="outline"
              size="sm"
              className={`border-border h-8 ${starred ? 'text-warning border-warning' : 'text-foreground hover:bg-secondary'}`}
              onClick={handleStar}
              disabled={starring}
            >
              <Star className={`w-3.5 h-3.5 mr-1.5 ${starred ? 'fill-warning' : ''}`} />
              {starred ? i18n.t('已收藏') : i18n.t('收藏')}
              <button
                type="button"
                className="ml-1.5 text-xs text-muted-foreground hover:text-accent hover:underline"
                onClick={(e) => { e.stopPropagation(); navigate(`/repos/${repo.full_name}/stargazers`); }}
              >
                {formatNumber(repo.stargazers_count)}
              </button>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="border-border hover:bg-secondary h-8"
              onClick={() => setForkConfirmOpen(true)}
              disabled={forking}
            >
              {forking
                ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />{i18n.t('Fork 中')}</>
                : <><GitFork className="w-3.5 h-3.5 mr-1.5" />Fork</>
              }
              <span className="ml-1.5 text-xs text-muted-foreground">{formatNumber(repo.forks_count)}</span>
            </Button>
          </>
        )}
        {isOwner && (
          <>
            <Button
              variant="outline"
              size="sm"
              className="border-border hover:bg-secondary h-8"
              onClick={() => navigate(`/repos/${repo.full_name}/stargazers`)}
            >
              <Star className="w-3.5 h-3.5 mr-1.5 text-warning" />
              {i18n.t('收藏者')}<span className="ml-1.5 text-xs text-muted-foreground">{formatNumber(repo.stargazers_count)}</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="border-border hover:bg-secondary h-8"
              onClick={() => navigate(`/repos/${repo.full_name}/forks`)}
            >
              <Network className="w-3.5 h-3.5 mr-1.5" />
              {i18n.t('查看 Forks')}<span className="ml-1.5 text-xs text-muted-foreground">{formatNumber(repo.forks_count)}</span>
            </Button>
          </>
        )}
        {repo.license && (
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Tag className="w-3.5 h-3.5" />
            {repo.license.spdx_id}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {([
          { label: i18n.t('代码浏览'),        icon: Code,           path: 'code',          count: null,                   permission: 'read' as const },
          { label: i18n.t('产物下载'),        icon: Package,        path: 'artifacts',     count: null,                   permission: 'read' as const },
          { label: i18n.t('Pages 部署'),      icon: Globe,          path: 'pages',         count: null,                   permission: 'push' as const },
          { label: 'Issues',          icon: AlertCircle,    path: 'issues',        count: openIssueCount, permission: 'read' as const },
          { label: 'Pull Requests',   icon: GitPullRequest, path: 'pulls',         count: openPulls?.repository === `${owner}/${repoName}` ? openPulls.count : null, permission: 'read' as const },
          { label: i18n.t('提交历史'),        icon: Clock,          path: 'commits',       count: null,                   permission: 'read' as const },
          { label: canPush ? i18n.t('分支管理') : i18n.t('分支浏览'), icon: GitBranch, path: 'branches', count: null, permission: 'read' as const },
          { label: 'Actions',         icon: Play,           path: 'actions',       count: null,                   permission: 'read' as const },
          { label: i18n.t('协作者'),          icon: Users,          path: 'collaborators', count: null,                   permission: 'admin' as const },
          { label: i18n.t('上传文件'),        icon: Upload,         path: 'upload',        count: null,                   permission: 'push' as const },
          { label: 'Discussions',     icon: MessageCircle,  path: 'discussions',   count: null,                   permission: 'read' as const },
          { label: 'Wiki',            icon: BookOpen,       path: 'wiki',          count: null,                   permission: 'read' as const },
          { label: 'Projects',        icon: LayoutGrid,     path: 'projects',      count: null,                   permission: 'read' as const },
        ] as Array<{ label: string; icon: React.ElementType; path: string; count: number | null; permission: 'read' | 'push' | 'admin' }>)
          .filter((item) => {
        if (item.permission === 'admin') return canAdmin;
        if (item.permission === 'push') return canPush;
        return true;
      })
          .map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.path}
                type="button"
                className="relative bg-card border border-border rounded-lg p-3 hover:bg-secondary/50 transition-colors text-left group"
                onClick={() => navigate(`/repos/${repo.full_name}/${item.path}`)}
              >
                <div className="flex items-center gap-2">
                  <Icon className="w-4 h-4 text-muted-foreground group-hover:text-accent transition-colors shrink-0" />
                  <span className="text-sm text-foreground group-hover:text-accent transition-colors truncate">{item.label}</span>
                  {item.count !== null && (
                    <Badge variant="outline" className="absolute right-3 top-1/2 -translate-y-1/2 border-border text-muted-foreground text-xs shrink-0">
                      {item.count}
                    </Badge>
                  )}
                </div>
              </button>
            );
          })}

        {!isOwner && (
          <button
            type="button"
            className="bg-card border border-border rounded-lg p-3 hover:bg-secondary/50 transition-colors text-left group"
            onClick={() => navigate(`/repos/${repo.full_name}/forks`)}
          >
            <div className="flex items-center gap-2">
              <Network className="w-4 h-4 text-muted-foreground group-hover:text-accent transition-colors shrink-0" />
              <span className="text-sm text-foreground group-hover:text-accent transition-colors truncate">{i18n.t('Fork 列表')}</span>
              <Badge variant="outline" className="ml-auto border-border text-muted-foreground text-xs shrink-0">
                {formatNumber(repo.forks_count)}
              </Badge>
            </div>
          </button>
        )}
      </div>

      <Tabs defaultValue="readme" className="space-y-4">
        <TabsList className="bg-secondary border border-border">
          <TabsTrigger value="readme" className="data-[state=active]:bg-card data-[state=active]:text-foreground text-muted-foreground">
            README
          </TabsTrigger>
          <TabsTrigger value="commits" className="data-[state=active]:bg-card data-[state=active]:text-foreground text-muted-foreground">
            {i18n.t('最近提交')}</TabsTrigger>
          <TabsTrigger value="stats" className="data-[state=active]:bg-card data-[state=active]:text-foreground text-muted-foreground">
            {i18n.t('统计')}</TabsTrigger>
        </TabsList>

        <TabsContent value="readme">
          <Card className="bg-card border-border">
            <CardContent className="p-6">
              {readme ? (
                <div className="flex justify-end -mt-4 -mr-4 mb-1 gap-1">
                  <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px] text-muted-foreground hover:text-foreground gap-0.5" onClick={() => { void handleCopy(readme, 'readme'); }}>
                    {copiedKey === 'readme'
                      ? <Check className="w-2 h-2 text-emerald-600 dark:text-emerald-400" style={{ width: 10, height: 10 }} />
                      : <Copy className="w-2 h-2" style={{ width: 10, height: 10 }} />}
                    {copiedKey === 'readme' ? i18n.t('已复制') : i18n.t('复制')}
                  </Button>
                  {canPush && (
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px] text-muted-foreground hover:text-foreground gap-0.5" onClick={openReadmeEdit}>
                      <Pencil className="w-2 h-2" style={{ width: 10, height: 10 }} />{i18n.t('编辑')}
                    </Button>
                  )}
                </div>
              ) : metaLoading ? (
                <div className="flex justify-end -mt-4 -mr-4 mb-1 h-6" />
              ) : null}
              {readme ? (
                <MarkdownRenderer
                  content={readme}
                  repoContext={repo ? { owner: repo.owner.login, repo: repo.name, branch: repo.default_branch } : undefined}
                  onLinkClick={async (href) => {
                    if (!href) return false;

                    if (href.startsWith('#')) return false;

                    if (/^(https?:|mailto:|tel:)/.test(href)) {
                      window.open(href, '_blank');
                      return true;
                    }

                    if (href.endsWith('.md') || href.toLowerCase().includes('readme')) {
                      toast.loading('正在切换语言...', { id: 'lang-switch' });
                      try {
                        const cleanPath = href.replace(/^\.\//, '').replace(/^\//, '');
                        const res = await getFileContent(
                          repo?.owner.login || '',
                          repo?.name || '',
                          cleanPath,
                          repo?.default_branch
                        );

                        if (res && res.content) {
                          const decoded = decodeBase64Content(res.content);
                          setReadme(decoded);
                          toast.success('语言已切换');
                        } else {
                          toast.error('未找到该语言文件');
                        }
                      } catch (e) {
                        toast.error('切换失败，文件可能不存在');
                      } finally {

                        toast.dismiss('lang-switch');
                      }
                      return true;
                    }

                    return false;
                  }}
                />
              ) : metaLoading ? (
                <div className="space-y-3 py-2">
                  <Skeleton className="h-4 w-3/4 bg-muted" />
                  <Skeleton className="h-4 w-full bg-muted" />
                  <Skeleton className="h-4 w-5/6 bg-muted" />
                  <Skeleton className="h-24 w-full bg-muted" />
                </div>
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  <Code className="w-10 h-10 mx-auto mb-3" />
                  <p>{i18n.t('暂无 README')}</p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="commits">
          <Card className="bg-card border-border">
            <CardContent className="p-0">
              {commits.length === 0 ? (
                metaLoading ? (
                  <div className="divide-y divide-border p-4">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="flex items-center gap-3 py-3">
                        <Skeleton className="w-7 h-7 rounded-full bg-muted" />
                        <div className="flex-1 space-y-2">
                          <Skeleton className="h-4 w-2/3 bg-muted" />
                          <Skeleton className="h-3 w-1/3 bg-muted" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8 text-muted-foreground">{i18n.t('暂无提交记录')}</div>
                )
              ) : (
                <div className="divide-y divide-border">
                  {commits.map((commit) => (
                    <div key={commit.sha} className="p-4 hover:bg-secondary/50 transition-colors">
                      <div className="flex items-start gap-3">
                        <Avatar className="w-7 h-7 shrink-0">
                          <AvatarImage src={commit.author?.avatar_url} loading="lazy" />
                          <AvatarFallback className="bg-secondary text-xs">
                            {commit.commit.author.name.substring(0, 1)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-foreground font-medium line-clamp-1 text-balance">
                            {commit.commit.message.split('\n')[0]}
                          </p>
                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                            <span className="text-xs text-muted-foreground">
                              {commit.commit.author.name}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {formatRelativeTime(commit.commit.author.date)}
                            </span>
                          </div>
                        </div>
                        <a
                          href={commit.html_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <code className="text-xs bg-secondary border border-border px-2 py-1 rounded font-mono text-accent hover:bg-secondary/80">
                            {commit.sha.substring(0, 7)}
                          </code>
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
          <div className="text-center mt-3">
            <Button
              variant="outline"
              size="sm"
              className="border-border hover:bg-secondary"
              onClick={() => navigate(`/repos/${repo.full_name}/commits`)}
            >
              {i18n.t('查看全部提交')}<ChevronRight className="w-4 h-4 ml-1" />
            </Button>
          </div>
        </TabsContent>

        <TabsContent value="stats">
          <div className="space-y-4">
            <Card className="bg-card border-border">
              <CardContent className="p-4 grid grid-cols-2 md:grid-cols-3 gap-4">
                {[
                  { label: i18n.t('默认分支'), value: repo.default_branch, icon: GitBranch },
                  { label: i18n.t('最近推送'), value: formatRelativeTime(repo.pushed_at), icon: Clock },
                  { label: i18n.t('仓库大小'), value: `${(repo.size / 1024).toFixed(1)} MB`, icon: Code },
                ].map((stat) => {
                  const Icon = stat.icon;
                  return (
                    <div key={stat.label} className="space-y-1">
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Icon className="w-3 h-3" />
                        {stat.label}
                      </div>
                      <p className="text-sm font-medium text-foreground">{stat.value}</p>
                    </div>
                  );
                })}
              </CardContent>
            </Card>

            {langEntries.length > 0 && (
              <Card className="bg-card border-border">
                <CardContent className="p-4 space-y-3">
                  <h3 className="text-sm font-medium text-foreground">{i18n.t('编程语言')}</h3>
                  <div className="flex h-2 rounded-full overflow-hidden gap-px">
                    {langEntries.map(([lang, bytes]) => (
                      <div
                        key={lang}
                        className="h-full first:rounded-l-full last:rounded-r-full"
                        style={{
                          width: `${(bytes / totalBytes) * 100}%`,
                          backgroundColor: getLanguageColor(lang),
                        }}
                        title={`${lang}: ${((bytes / totalBytes) * 100).toFixed(1)}%`}
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {langEntries.map(([lang, bytes]) => (
                      <div key={lang} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span
                          className="w-3 h-3 rounded-full"
                          style={{ backgroundColor: getLanguageColor(lang) }}
                        />
                        <span className="text-foreground">{lang}</span>
                        <span>{((bytes / totalBytes) * 100).toFixed(1)}%</span>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {repo.topics && repo.topics.length > 0 && (
              <Card className="bg-card border-border">
                <CardContent className="p-4 space-y-2">
                  <h3 className="text-sm font-medium text-foreground">Topics</h3>
                  <div className="flex flex-wrap gap-2">
                    {repo.topics.map((topic) => (
                      <Badge
                        key={topic}
                        variant="outline"
                        className="border-accent/40 text-accent bg-accent/10 text-xs cursor-pointer hover:bg-accent/20 transition-colors"
                        onClick={() => navigate(`/search?q=${encodeURIComponent(topic)}`)}
                      >
                        {topic}
                      </Badge>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={repoInfoOpen} onOpenChange={setRepoInfoOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md bg-card border-border p-4 flex flex-col max-h-[85vh] gap-2">
          <DialogHeader>
            <DialogTitle className="text-foreground flex items-center gap-2">
              <Info className="w-5 h-5 text-primary" />
              {i18n.t('仓库详细信息')}
            </DialogTitle>
          </DialogHeader>
                    {repo && (
            <div className="flex-1 overflow-y-auto min-h-0 space-y-3 pr-1 [&::-webkit-scrollbar]:hidden pb-1" style={{ scrollbarWidth: 'none' }}>

              <div className="space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg font-bold text-foreground font-mono break-all leading-tight">{repo.full_name}</h2>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <Badge variant="outline" className="bg-secondary/50 text-muted-foreground border-none">
                    {repo.private ? <><Lock className="w-3 h-3 mr-1" />{i18n.t('私有')}</> : <><Globe className="w-3 h-3 mr-1" />{i18n.t('公开')}</>}
                  </Badge>
                  {repo.archived && <Badge variant="outline" className="bg-warning/10 text-warning border-none">{i18n.t('已归档')}</Badge>}
                  {repo.fork && <Badge variant="outline" className="bg-secondary/50 text-muted-foreground border-none">Fork</Badge>}
                  {repo.license && <Badge variant="outline" className="bg-secondary/50 text-muted-foreground border-none">{repo.license.name}</Badge>}
                </div>
              </div>

              {repo.description && (
                <p className="text-sm text-foreground/80 leading-normal whitespace-pre-wrap break-words">
                  {repo.description}
                </p>
              )}

              <div className="grid grid-cols-4 gap-2 py-3 border-y border-border/50">
                <div className="flex flex-col items-center justify-center">
                  <span className="text-lg font-bold text-foreground">{formatNumber(repo.stargazers_count)}</span>
                  <span className="text-[10px] text-muted-foreground uppercase tracking-wider mt-0.5">Stars</span>
                </div>
                <div className="flex flex-col items-center justify-center border-l border-border/50">
                  <span className="text-lg font-bold text-foreground">{formatNumber(repo.forks_count)}</span>
                  <span className="text-[10px] text-muted-foreground uppercase tracking-wider mt-0.5">Forks</span>
                </div>
                <div className="flex flex-col items-center justify-center border-l border-border/50">
                  <span className="text-lg font-bold text-foreground">{formatNumber(repo.watchers_count)}</span>
                  <span className="text-[10px] text-muted-foreground uppercase tracking-wider mt-0.5">Watch</span>
                </div>
                <div className="flex flex-col items-center justify-center border-l border-border/50">
                  <span className="text-lg font-bold text-foreground">{formatNumber(openIssueCount ?? repo.open_issues_count)}</span>
                  <span className="text-[10px] text-muted-foreground uppercase tracking-wider mt-0.5">Issues</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-y-3 gap-x-4 text-sm">
                {repo.language && (
                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] text-muted-foreground uppercase tracking-wider">{i18n.t('主要语言')}</span>
                    <span className="text-foreground font-medium flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: getLanguageColor(repo.language) }} />
                      {repo.language}
                    </span>
                  </div>
                )}
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] text-muted-foreground uppercase tracking-wider">{i18n.t('默认分支')}</span>
                  <span className="text-foreground font-mono font-medium">{repo.default_branch}</span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] text-muted-foreground uppercase tracking-wider">{i18n.t('大小')}</span>
                  <span className="text-foreground font-medium">{(repo.size / 1024).toFixed(2)} MB</span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] text-muted-foreground uppercase tracking-wider">{i18n.t('最后推送')}</span>
                  <span className="text-foreground font-medium">{formatRelativeTime(repo.pushed_at)}</span>
                </div>
              </div>

              {repo.homepage && (
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] text-muted-foreground uppercase tracking-wider">{i18n.t('主页')}</span>
                  <a href={repo.homepage} target="_blank" rel="noopener noreferrer" className="text-primary text-sm hover:underline break-all truncate">
                    {repo.homepage}
                  </a>
                </div>
              )}

              {repo.topics && repo.topics.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {repo.topics.map((t) => (
                    <span key={t} className="text-xs px-2.5 py-1 rounded-full bg-primary/10 text-primary border border-primary/20">{t}</span>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                <span className="text-[11px] text-muted-foreground uppercase tracking-wider">{i18n.t('克隆地址')}</span>
                <div className="bg-secondary/30 border border-border rounded-lg p-1 flex items-center gap-2">
                  <code className="text-foreground font-mono text-xs break-all flex-1 pl-2 select-all">{repo.clone_url}</code>
                  <Button variant="ghost" size="icon" className="w-7 h-7 text-muted-foreground hover:bg-background shrink-0" onClick={(e) => { e.currentTarget.blur(); void handleCopy(repo.clone_url, 'clone'); }}>
                    {copiedKey === 'clone'
                      ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      : <Copy className="w-3.5 h-3.5" />}
                  </Button>
                </div>
                <div className="bg-secondary/30 border border-border rounded-lg p-1 flex items-center gap-2">
                  <code className="text-foreground font-mono text-xs break-all flex-1 pl-2 select-all">{repo.ssh_url}</code>
                  <Button variant="ghost" size="icon" className="w-7 h-7 text-muted-foreground hover:bg-background shrink-0" onClick={(e) => { e.currentTarget.blur(); void handleCopy(repo.ssh_url, 'ssh'); }}>
                    {copiedKey === 'ssh'
                      ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      : <Copy className="w-3.5 h-3.5" />}
                  </Button>
                </div>
              </div>
            </div>
          )}
          <div className="pt-1 mt-auto shrink-0">
            <Button variant="secondary" className="w-full h-10 font-medium bg-secondary hover:bg-secondary/80 text-foreground rounded-xl transition-colors" onClick={() => setRepoInfoOpen(false)}>{i18n.t('关闭')}</Button>
          </div>
        </DialogContent>
      </Dialog>

        <Dialog open={readmeDialogOpen} onOpenChange={setReadmeDialogOpen}>
          <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-2xl bg-card border-border">
            <DialogHeader>
              <DialogTitle className="text-foreground flex items-center gap-2">
                <Pencil className="w-4 h-4" />编辑 README.md
              </DialogTitle>
            </DialogHeader>
            <Textarea
              value={readmeDraft}
              onChange={(e) => setReadmeDraft(e.target.value)}
              className="bg-secondary border-border text-foreground font-mono text-xs min-h-[400px] max-h-[60vh]"
              placeholder={"# 标题\n\n支持 Markdown 语法"}
            />
            <DialogFooter className="flex flex-row justify-end gap-3 mt-6 sm:space-x-0" >
              <Button className="min-w-[80px] px-4" variant="outline" size="sm" onClick={() => setReadmeDialogOpen(false)} disabled={savingReadme}>
                取消
              </Button>
              <Button className="min-w-[80px] px-4" size="sm" onClick={saveReadme} disabled={savingReadme}>
                {savingReadme ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />保存中…</> : '保存'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

      <AlertDialog open={forkConfirmOpen} onOpenChange={setForkConfirmOpen}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-md bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-primary" />
              {i18n.t('Fork 仓库')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground text-sm">
              {i18n.t('将把此仓库 Fork 到你的账号下。')}
              <code className="block mt-2 font-mono text-foreground bg-secondary px-2 py-1.5 rounded text-xs break-all">
                {owner}/{repoName}
              </code>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex flex-row justify-end gap-3 mt-6 sm:space-x-0">
            <AlertDialogCancel className="min-w-[80px] px-4 border-border hover:bg-secondary">{i18n.t('取消')}</AlertDialogCancel>
            <AlertDialogAction
              className="min-w-[100px] px-6 bg-primary text-primary-foreground hover:bg-primary/90"
              onClick={(e) => { e.preventDefault(); confirmFork(); }}
            >
              {i18n.t('确认 Fork')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </div>
    </PullToRefresh>

  );
}

const safeCopy = async (text: string): Promise<boolean> => {

  const bridge = (window as any).AndroidBridge;
  if (bridge && typeof bridge.writeClipboard === "function") {
    try {
      bridge.writeClipboard(text);
      return true;
    } catch (e) {
      console.error("原生复制失败", e);
    }
  }

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {}

  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;";
    document.body.appendChild(el);
    el.select();
    el.setSelectionRange(0, 99999);
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    window.getSelection()?.removeAllRanges();
    return ok;
  } catch (e) {
    return false;
  }
};
