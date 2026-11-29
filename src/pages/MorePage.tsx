
import { useCallback, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getCurrentRepo } from '@/lib/repo-tracker';
import { toast } from 'sonner';
import { ssGet, ssSet, ssRemove } from '@/lib/storage';
import { saveListScroll, clearListScroll, readListScroll } from '@/lib/scrollRestore';
import { AI_ENABLED } from "@/config/features";
import {
  Home,
  BookOpen,
  Bell,
  Search,
  Activity,
  Code2,
  Package2,
  Users,
  Download,
  Braces,
  Sparkles,
  Settings,
  Star,
  GitPullRequest,
  GitBranch,
  History,
  FileCode2,
  GitFork,
  Eye,
  Upload,
  Globe,
  MessageSquare,
  FolderKanban,
  NotebookPen,
  ListTodo,
  Zap,
  Boxes,
  type LucideIcon,
} from 'lucide-react';

interface GlobalFeature {
  label: string;
  desc: string;
  path: string;
  icon: LucideIcon;
}

interface RepoFeature {
  label: string;
  sub: string;
}

const globalFeatures: GlobalFeature[] = [
  { label: '首页', desc: '仪表盘总览', path: '/', icon: Home },
  { label: '仓库列表', desc: '创建/删除/编辑仓库', path: '/repos', icon: BookOpen },
  { label: '通知', desc: '未读通知与批量已读', path: '/notifications', icon: Bell },
  { label: '搜索', desc: '全局搜索仓库/代码/用户', path: '/search', icon: Search },
  { label: '我的收藏', desc: '已 Star 的仓库', path: '/starred', icon: Star },
  { label: '活动', desc: '动态时间线', path: '/activity', icon: Activity },
  { label: 'Gists', desc: '代码片段管理', path: '/gists', icon: Code2 },
  { label: 'Packages', desc: '软件包制品', path: '/packages', icon: Package2 },
  { label: '账号管理', desc: '多账号切换', path: '/accounts', icon: Users },
  { label: '数据导出', desc: '导出仓库/Issue 数据', path: '/export', icon: Download },
  { label: 'GraphQL Playground', desc: 'GraphQL 调试台', path: '/graphql-playground', icon: Braces },
  ...(AI_ENABLED ? [{ label: 'AI 助手', desc: 'AI 任务规划与执行', path: '/ai-assistant', icon: Sparkles }] : []),
  { label: '后台任务', desc: '查看进行中的镜像/复制等任务', path: '/tasks', icon: ListTodo },
  { label: '设置', desc: AI_ENABLED ? '外观/账号/AI 配置' : '外观/账号', path: '/settings', icon: Settings },
];

const repoFeatures: RepoFeature[] = [
  { label: 'Issues', sub: '/issues' },
  { label: 'Pull Requests', sub: '/pulls' },
  { label: 'PR Diff', sub: '/pulls/{n}/diff' },
  { label: '代码浏览', sub: '/code' },
  { label: '提交历史', sub: '/commits' },
  { label: '分支管理', sub: '/branches' },
  { label: '协作者', sub: '/collaborators' },
  { label: 'Actions', sub: '/actions' },
  { label: 'Packages', sub: '/packages' },
  { label: 'Projects', sub: '/projects' },
  { label: 'Discussions', sub: '/discussions' },
  { label: 'Wiki', sub: '/wiki' },
  { label: '批量上传', sub: '/upload' },
  { label: 'Pages 部署', sub: '/pages' },
  { label: '仓库产物', sub: '/artifacts' },
  { label: 'Forks', sub: '/forks' },
  { label: 'Stargazers', sub: '/stargazers' },
];

const repoIcons: Record<string, LucideIcon> = {
  'Issues': ListTodo,
  'Pull Requests': GitPullRequest,
  'PR Diff': FileCode2,
  '代码浏览': FileCode2,
  '提交历史': History,
  '分支管理': GitBranch,
  '协作者': Users,
  'Actions': Zap,
  'Packages': Package2,
  'Projects': FolderKanban,
  'Discussions': MessageSquare,
  'Wiki': NotebookPen,
  '批量上传': Upload,
  'Pages 部署': Globe,
  '仓库产物': Boxes,
  'Forks': GitFork,
  'Stargazers': Eye,
};

export default function MorePage() {
  const navigate = useNavigate();
  const MORE_SCROLL_KEY = 'more:scroll';
  const MORE_RETURNING_KEY = 'more_is_returning';
  const restoredRef = useRef(false);

  const rememberScroll = useCallback(() => {
    ssSet(MORE_RETURNING_KEY, '1');
    saveListScroll(MORE_SCROLL_KEY);
  }, []);

  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;

    const isReturning = ssGet(MORE_RETURNING_KEY) === '1';
    if (!isReturning) {
      window.scrollTo(0, 0);
      clearListScroll(MORE_SCROLL_KEY);
      return;
    }

    ssRemove(MORE_RETURNING_KEY);
    const y = readListScroll(MORE_SCROLL_KEY);
    if (y <= 0) return;

    let attempts = 0;
    const tryScroll = () => {
      window.scrollTo(0, y);
      document.documentElement.scrollTop = y;
      document.body.scrollTop = y;
      const actual = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
      if (Math.abs(actual - y) <= 2 || attempts >= 120) {
        clearListScroll(MORE_SCROLL_KEY);
      } else {
        attempts++;
        setTimeout(tryScroll, 30);
      }
    };
    let frames = 0;
    const raf = () => {
      frames++;
      if (frames >= 2) tryScroll();
      else requestAnimationFrame(raf);
    };
    requestAnimationFrame(raf);
  }, []);

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-lg font-semibold text-foreground">全部功能</h1>
        <p className="text-sm text-muted-foreground mt-1">
          GitHubM 提供 30+ 功能模块。移动端底部导航仅保留 5 个核心入口，
          其余功能均可从此处直达；「仓库内功能」请先进入目标仓库。
        </p>
      </div>

      <section>
        <h2 className="text-sm font-medium text-foreground mb-3">全局功能</h2>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
          {globalFeatures.map((f) => {
            const Icon = f.icon;
            return (
              <Link
                key={f.path}
                to={f.path}
                onClick={rememberScroll}
                className="group bg-card border border-border rounded-xl p-4 hover:border-primary/50
                           hover:shadow-sm transition-colors flex flex-col gap-2"
              >
                <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground group-hover:text-primary transition-colors">
                    {f.label}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">{f.desc}</p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      <section>
        <h2 className="text-sm font-medium text-foreground mb-1">仓库内功能</h2>
        <p className="text-xs text-muted-foreground mb-3">
          进入任意仓库详情页后，可在其标签页/菜单中访问以下模块：
        </p>
        <div className="flex flex-wrap gap-2">
          {repoFeatures.map((f) => {
            const Icon = repoIcons[f.label] ?? FileCode2;
            return (
              <button
                        type="button"
                        key={f.label}
                        onClick={() => {
                          rememberScroll();
                          const currentRepo = getCurrentRepo();
                          if (currentRepo) {
                            
                            
                            const path = `/repos/${currentRepo}${f.sub.split('/{n}')[0]}`;
                            navigate(path);
                          } else {
                            toast.info(`请先进入任意仓库详情页，再访问「${f.label}」功能`, { duration: 3000 });
                          }
                        }}
                        className="inline-flex items-center gap-1.5 bg-secondary/60 border border-border
                          rounded-full px-3 py-1.5 text-xs text-foreground/80 hover:bg-secondary active:scale-95 transition-all cursor-pointer"
                      >
                        <Icon className="w-3.5 h-3.5 text-muted-foreground" />
                        {f.label}
                        <span className="text-muted-foreground/70 font-mono">{f.sub}</span>
                      </button>
              
            );
          })}
        </div>
      </section>
    </div>
  );
}
