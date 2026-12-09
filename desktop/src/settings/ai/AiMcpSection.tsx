import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { native } from '../../api';
import { localizeBackendError } from '../../backendErrorModel';
import {
  DEFAULT_LOCAL_MCP_PORT,
  classifyExternalMcpSafetyTier,
  validateMcpServerUrl,
  type ExternalMcpServerConfig,
  type LocalMcpServerStatus,
} from '../../assistant/mcpModel';
import {
  MCP_SERVERS_UPDATED_EVENT,
  discoverExternalMcpServerTools,
  exportLocalMcpReadOnlyManifest,
  getLocalMcpClientConfigSnippet,
  getLocalMcpServerStatus,
  loadExternalMcpServers,
  saveExternalMcpServers,
  startLocalMcpServer,
  stopLocalMcpServer,
} from '../../assistant/mcpRuntime';

type NoticeState = {
  tone: 'neutral' | 'ok' | 'error';
  text: string;
};

function UiIcon({
  src,
  size = 12,
  className,
}: {
  src: string;
  size?: number;
  className?: string;
}) {
  return (
    <img
      src={`/reference/ui/${src}`}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      className={className}
      style={{ objectFit: 'contain', flexShrink: 0 }}
    />
  );
}

export default function AiMcpSection() {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const lang: 'zh' | 'en' = en ? 'en' : 'zh';
  const L = (zh: string, english: string) => (en ? english : zh);

  const mountedRef = useRef(true);
  const [mcpStatus, setMcpStatus] = useState<LocalMcpServerStatus>({
    running: false,
    url: '',
    port: DEFAULT_LOCAL_MCP_PORT,
    toolCount: 0,
    authHeaderPreview: '',
  });
  const [mcpPortInput, setMcpPortInput] = useState<string>(String(DEFAULT_LOCAL_MCP_PORT));
  const [mcpServerBusy, setMcpServerBusy] = useState(false);
  const [mcpCopied, setMcpCopied] = useState(false);
  const [mcpNotice, setMcpNotice] = useState<NoticeState | null>(null);
  const [mcpServers, setMcpServers] = useState<ExternalMcpServerConfig[]>(loadExternalMcpServers);
  const [newMcpName, setNewMcpName] = useState('');
  const [newMcpUrl, setNewMcpUrl] = useState('');
  const [newMcpAllowRead, setNewMcpAllowRead] = useState(true);
  const [discoveringServerIds, setDiscoveringServerIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    mountedRef.current = true;
    const onServersUpdated = () => {
      if (mountedRef.current) {
        setMcpServers(loadExternalMcpServers());
      }
    };
    window.addEventListener(MCP_SERVERS_UPDATED_EVENT, onServersUpdated);
    return () => {
      mountedRef.current = false;
      window.removeEventListener(MCP_SERVERS_UPDATED_EVENT, onServersUpdated);
    };
  }, []);

  const refreshLocalMcpStatus = useCallback(async () => {
    if (!native) return;
    try {
      const status = await getLocalMcpServerStatus();
      if (!mountedRef.current) return;
      setMcpStatus(status);
      if (status.port >= 1024) {
        setMcpPortInput(String(status.port));
      }
    } catch {
      // keep last known status
    }
  }, []);

  useEffect(() => {
    void refreshLocalMcpStatus();
  }, [refreshLocalMcpStatus]);

  const handleToggleLocalMcpServer = async () => {
    setMcpServerBusy(true);
    setMcpNotice(null);
    try {
      if (mcpStatus.running) {
        await stopLocalMcpServer();
        const nextStatus = await getLocalMcpServerStatus();
        if (!mountedRef.current) return;
        setMcpStatus(nextStatus);
        setMcpNotice({
          tone: 'neutral',
          text: L('本地 MCP 服务已停止。', 'Local MCP server stopped.'),
        });
      } else {
        const parsedPort = Number.parseInt(mcpPortInput.trim(), 10);
        if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
          setMcpNotice({
            tone: 'error',
            text: L('端口必须是 1024 到 65535 之间的整数。', 'Port must be an integer between 1024 and 65535.'),
          });
          return;
        }
        const started = await startLocalMcpServer(parsedPort);
        if (!mountedRef.current) return;
        setMcpStatus(started);
        setMcpPortInput(String(started.port));
        setMcpNotice({
          tone: 'ok',
          text: L(
            `本地 MCP 服务已启动（${started.url}，暴露 ${started.toolCount} 个只读工具）。`,
            `Local MCP server started at ${started.url} (${started.toolCount} read-only tools exposed).`,
          ),
        });
      }
    } catch (err) {
      if (mountedRef.current) {
        setMcpNotice({ tone: 'error', text: localizeBackendError(err, lang) });
      }
    } finally {
      if (mountedRef.current) setMcpServerBusy(false);
    }
  };

  const handleCopyLocalMcpConfig = async () => {
    setMcpNotice(null);
    try {
      const snippet = await getLocalMcpClientConfigSnippet();
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(snippet);
      }
      if (!mountedRef.current) return;
      setMcpCopied(true);
      setMcpNotice({
        tone: 'ok',
        text: L('已复制 MCP 客户端连接配置到剪贴板。', 'Copied MCP client config JSON to clipboard.'),
      });
      setTimeout(() => {
        if (mountedRef.current) setMcpCopied(false);
      }, 2200);
    } catch (err) {
      if (mountedRef.current) {
        setMcpNotice({ tone: 'error', text: localizeBackendError(err, lang) });
      }
    }
  };

  const handleAddExternalMcpServer = () => {
    setMcpNotice(null);
    const trimmedName = newMcpName.trim();
    const urlCheck = validateMcpServerUrl(newMcpUrl);
    if (!trimmedName) {
      setMcpNotice({
        tone: 'error',
        text: L('请填写外部 MCP 服务器名称。', 'Please enter a name for the external MCP server.'),
      });
      return;
    }
    if (!urlCheck.ok) {
      setMcpNotice({
        tone: 'error',
        text: en ? urlCheck.messageEn : urlCheck.messageZh,
      });
      return;
    }
    const id = `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const nextServer: ExternalMcpServerConfig = {
      id,
      name: trimmedName,
      url: urlCheck.normalizedUrl,
      enabled: true,
      allowDirectRead: newMcpAllowRead,
      discoveredTools: [],
    };
    const saved = saveExternalMcpServers([...mcpServers, nextServer]);
    setMcpServers(saved);
    setNewMcpName('');
    setNewMcpUrl('');
    setMcpNotice({
      tone: 'ok',
      text: L(
        `已添加外部 MCP 服务「${trimmedName}」，可点击「探测工具」获取工具清单。`,
        `Added external MCP server "${trimmedName}". Click Discover Tools to inspect its tools.`,
      ),
    });
  };

  const handleToggleExternalMcpEnabled = (id: string, enabled: boolean) => {
    const saved = saveExternalMcpServers(
      mcpServers.map(s => (s.id === id ? { ...s, enabled } : s)),
    );
    setMcpServers(saved);
  };

  const handleToggleExternalMcpDirectRead = (id: string, allowDirectRead: boolean) => {
    const saved = saveExternalMcpServers(
      mcpServers.map(s => (s.id === id ? { ...s, allowDirectRead } : s)),
    );
    setMcpServers(saved);
  };

  const handleDiscoverExternalMcpServer = async (id: string) => {
    setDiscoveringServerIds(prev => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setMcpNotice(null);
    try {
      const { server, discovery } = await discoverExternalMcpServerTools(id);
      if (!mountedRef.current) return;
      setMcpServers(loadExternalMcpServers());
      const readCount = server.discoveredTools.filter(
        t => classifyExternalMcpSafetyTier(t, server.allowDirectRead) === 'read',
      ).length;
      setMcpNotice({
        tone: 'ok',
        text: L(
          `探测完成（${discovery.serverName || server.name}）：发现 ${server.discoveredTools.length} 个工具，其中 ${readCount} 个已挂载为只读能力。`,
          `Discovered ${server.discoveredTools.length} tools from ${discovery.serverName || server.name} (${readCount} mounted as read-only).`,
        ),
      });
    } catch (err) {
      if (mountedRef.current) {
        setMcpNotice({ tone: 'error', text: localizeBackendError(err, lang) });
      }
    } finally {
      if (mountedRef.current) {
        setDiscoveringServerIds(prev => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    }
  };

  const handleDeleteExternalMcpServer = (id: string) => {
    const saved = saveExternalMcpServers(mcpServers.filter(s => s.id !== id));
    setMcpServers(saved);
    setMcpNotice(null);
  };

  const localManifestCount = exportLocalMcpReadOnlyManifest().length;
  const handleClearExternalMcpBearer = useCallback((serverId: string) => {
    const next = loadExternalMcpServers().map(item =>
      item.id === serverId ? { ...item, bearerProfileId: undefined } : item,
    );
    saveExternalMcpServers(next);
    setMcpServers(loadExternalMcpServers());
  }, []);

  return (
    <section
      className="settingGroup ordisAiSettingsGroup"
      data-setting-section="ordis-mcp"
      aria-label={L('双向 MCP 生态（对外服务 & 外部工具）', 'Bidirectional MCP Ecosystem (Local Server & External Tools)')}
    >
      <div className="settingsSectionHeader">
        <h2>{L('双向 MCP 生态（对外服务 & 外部工具）', 'Bidirectional MCP Ecosystem (Local Server & External Tools)')}</h2>
        <span className={`ordisStatusBadge ${mcpStatus.running ? 'is-mint' : 'is-muted'}`}>
          {mcpStatus.running ? L('服务运行中', 'Server Running') : L('服务已停止', 'Server Stopped')}
        </span>
      </div>
      <p className="settingsHint">
        {L(
          '对外以只读本地 MCP Server 暴露 TennoLedger 能力给外部客户端，同时按最小权限接入受信任的外部 MCP 只读工具（带防注入隔离）。',
          'Expose TennoLedger read-only capabilities via a local MCP server while mounting external read-only MCP tools inside an untrusted-data sandbox.',
        )}
      </p>

      {mcpNotice && (
        <p
          role={mcpNotice.tone === 'error' ? 'alert' : 'status'}
          className={`ordisInlineNotice is-${mcpNotice.tone}`}
        >
          {mcpNotice.text}
        </p>
      )}

      <div className="ordisSubCard">
        <div className="ordisAiFieldHead">
          <span className="ordisAiFieldLabel" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <UiIcon src="wrench.png" size={13} />
            <span>{L('本地只读 MCP Server', 'Local Read-Only MCP Server')}</span>
          </span>
          <span className="ordisStatusBadge is-cyan">
            {L(
              `本地直连只读工具 ${mcpStatus.running ? mcpStatus.toolCount : localManifestCount} 个`,
              `${mcpStatus.running ? mcpStatus.toolCount : localManifestCount} local read-only tools`,
            )}
          </span>
        </div>

        <div className="ordisAiInlineRow" style={{ flexWrap: 'wrap' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <span>{L('监听端口', 'Port')}</span>
            <input
              type="number"
              min={1024}
              max={65535}
              className="ordisMonoInput"
              style={{ width: 108 }}
              aria-label={L('本地 MCP 服务端口', 'Local MCP server port')}
              value={mcpPortInput}
              disabled={mcpStatus.running || mcpServerBusy || !native}
              onChange={e => setMcpPortInput(e.target.value)}
            />
          </label>
          <button
            type="button"
            className={`ordisAiActionBtn ${mcpStatus.running ? 'is-crimson' : 'is-cyan'}`}
            disabled={mcpServerBusy || !native}
            data-ordis-denylist="true"
            onClick={() => void handleToggleLocalMcpServer()}
          >
            {mcpServerBusy ? (
              <UiIcon src="repeat.png" size={12} className="ordisSpin" />
            ) : mcpStatus.running ? (
              <UiIcon src="close.png" size={12} />
            ) : (
              <UiIcon src="link.png" size={12} />
            )}
            <span>
              {mcpStatus.running
                ? L('停止本地 MCP', 'Stop Local MCP')
                : L('启动本地 MCP', 'Start Local MCP')}
            </span>
          </button>
          <button
            type="button"
            className="ordisAiActionBtn"
            disabled={!mcpStatus.running || !native}
            data-ordis-denylist="true"
            onClick={() => void handleCopyLocalMcpConfig()}
          >
            <UiIcon src={mcpCopied ? 'tick.png' : 'copy.png'} size={12} />
            <span>
              {mcpCopied
                ? L('已复制配置', 'Config Copied')
                : L('复制客户端连接配置', 'Copy Client Config')}
            </span>
          </button>
        </div>

        <p className="ordisAiFieldHint" style={{ margin: 0 }} data-ordis-denylist="true">
          {mcpStatus.running
            ? L(
                `监听地址：${mcpStatus.url} · 鉴权预览：${mcpStatus.authHeaderPreview || 'Bearer ***'}（仅绑定 127.0.0.1，仅开放 readOnlyHint 工具）`,
                `Listening on ${mcpStatus.url} · Auth preview: ${mcpStatus.authHeaderPreview || 'Bearer ***'} (127.0.0.1 loopback only, readOnlyHint tools only)`,
              )
            : L(
                '仅绑定本机回环 127.0.0.1 并生成随机 Bearer Token；仅导出只读能力，绝不开放写操作给外部 MCP 客户端。',
                'Binds strictly to 127.0.0.1 with a random Bearer token and exposes read-only capabilities only.',
              )}
        </p>
      </div>

      <div className="ordisAiFieldBlock">
        <div className="ordisAiFieldHead">
          <span className="ordisAiFieldLabel" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <UiIcon src="link.png" size={13} />
            <span>{L(`外部 MCP 服务器 (${mcpServers.length})`, `External MCP Servers (${mcpServers.length})`)}</span>
          </span>
        </div>

        <div className="ordisAiInlineRow" style={{ flexWrap: 'wrap' }}>
          <input
            type="text"
            className="ordisTextInput"
            style={{ flex: '1 1 140px', minWidth: 140 }}
            aria-label={L('外部 MCP 名称', 'External MCP server name')}
            placeholder={L('名称（如 Wiki MCP）', 'Name (e.g. Wiki MCP)')}
            value={newMcpName}
            onChange={e => setNewMcpName(e.target.value)}
          />
          <input
            type="url"
            className="ordisMonoInput"
            style={{ flex: '2 1 220px', minWidth: 200 }}
            aria-label={L('外部 MCP 地址', 'External MCP server URL')}
            placeholder="https://mcp.example.com/mcp"
            value={newMcpUrl}
            onChange={e => setNewMcpUrl(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddExternalMcpServer();
              }
            }}
          />
          <button
            type="button"
            className="ordisAiActionBtn is-cyan"
            disabled={!newMcpName.trim() || !newMcpUrl.trim()}
            onClick={handleAddExternalMcpServer}
          >
            <UiIcon src="plus.png" size={12} />
            <span>{L('添加', 'Add')}</span>
          </button>
        </div>

        <label className="settingRow">
          <div>
            <span>{L('默认挂载新增服务器的只读工具', 'Mount read-only tools for newly added server')}</span>
            <small>
              {L(
                '仅挂载 readOnlyHint=true 且非破坏性工具，返回数据自动进入防注入沙箱。',
                'Mounts only readOnlyHint=true non-destructive tools inside an untrusted-data sandbox.',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            checked={newMcpAllowRead}
            onChange={e => setNewMcpAllowRead(e.target.checked)}
          />
        </label>

        {mcpServers.length === 0 ? (
          <p className="ordisAiFieldHint" style={{ marginTop: 2 }}>
            {L(
              '尚未配置外部 MCP 服务器。添加后可探测工具列表，远程地址须使用 HTTPS，本地回环允许 HTTP。',
              'No external MCP servers configured yet. Remote endpoints require HTTPS; loopback allows HTTP.',
            )}
          </p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0, margin: '4px 0 0', display: 'grid', gap: 6 }}>
            {mcpServers.map(server => {
              const isDiscovering = discoveringServerIds.has(server.id);
              const readTools = server.discoveredTools.filter(
                t => classifyExternalMcpSafetyTier(t, server.allowDirectRead) === 'read',
              );
              return (
                <li
                  key={server.id}
                  className={'ordisListItemCard' + (server.enabled ? ' is-accent' : '')}
                  style={{ flexDirection: 'column', alignItems: 'stretch' }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={L(`启用 ${server.name}`, `Enable ${server.name}`)}
                        checked={server.enabled}
                        onChange={e => handleToggleExternalMcpEnabled(server.id, e.target.checked)}
                      />
                      <strong style={{ fontSize: 12.5 }}>{server.name}</strong>
                      <code style={{ fontSize: 11.5, opacity: 0.85 }}>{server.url}</code>
                      {server.bearerProfileId && (
                        <span
                          className="ordisStatusBadge is-muted"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        >
                          <span>
                            {L(`密钥：${server.bearerProfileId}`, `Bearer: ${server.bearerProfileId}`)}
                          </span>
                          <button
                            type="button"
                            className="ordisAiActionBtn"
                            style={{ padding: '0 4px', minHeight: 18, fontSize: 11 }}
                            aria-label={L(
                              `清除 ${server.name} 密钥绑定`,
                              `Clear bearer profile for ${server.name}`,
                            )}
                            onClick={() => handleClearExternalMcpBearer(server.id)}
                          >
                            {L('解绑', 'Clear')}
                          </button>
                        </span>
                      )}
                      <span className="ordisStatusBadge is-cyan">
                        {L(
                          `已发现 ${server.discoveredTools.length} · 挂载 ${readTools.length}`,
                          `${server.discoveredTools.length} discovered · ${readTools.length} mounted`,
                        )}
                      </span>
                    </div>

                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <button
                        type="button"
                        className={`ordisAiActionBtn${server.allowDirectRead ? ' is-cyan' : ''}`}
                        onClick={() =>
                          handleToggleExternalMcpDirectRead(server.id, !server.allowDirectRead)
                        }
                      >
                        <span>{server.allowDirectRead ? L('只读已挂载', 'Read Mounted') : L('未挂载只读', 'Read Muted')}</span>
                      </button>
                      <button
                        type="button"
                        className="ordisAiActionBtn"
                        disabled={isDiscovering || !native}
                        onClick={() => void handleDiscoverExternalMcpServer(server.id)}
                      >
                        <UiIcon
                          src={isDiscovering ? 'repeat.png' : 'search.png'}
                          size={12}
                          className={isDiscovering ? 'ordisSpin' : undefined}
                        />
                        <span>{L('探测工具', 'Discover Tools')}</span>
                      </button>
                      <button
                        type="button"
                        className="ordisAiActionBtn is-crimson"
                        aria-label={L(`删除 ${server.name}`, `Delete ${server.name}`)}
                        data-ordis-denylist="true"
                        onClick={() => handleDeleteExternalMcpServer(server.id)}
                      >
                        <UiIcon src="delete.png" size={12} />
                      </button>
                    </div>
                  </div>

                  {server.discoveredTools.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {server.discoveredTools.map(tool => {
                        const tier = classifyExternalMcpSafetyTier(tool, server.allowDirectRead);
                        return (
                          <span
                            key={tool.name}
                            className={`ordisStatusBadge ${tier === 'read' ? 'is-mint' : 'is-muted'}`}
                            title={tool.description || tool.name}
                          >
                            {tool.name} ({tier === 'read' ? L('只读', 'read') : L('未挂载·仅限只读', 'not mounted · read-only only')})
                          </span>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
