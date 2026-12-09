import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  Copy,
  Download,
  Loader2,
  Play,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_PROFILES_STORAGE_KEY,
  getActiveAssistantProfile,
  parseStoredAssistantConfigStore,
  validateAssistantConfig,
} from './assistantConfigModel';
import {
  listEnvAssistantKeyProfiles,
  listSavedAssistantKeyProfiles,
} from './assistantKeyProfiles';
import { formatAssistantErrorMessage } from './assistant/errorModel';
import { showErrorToast, showSuccessToast } from './appToast';
import {
  BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS,
  buildLocalAiChoreographySpec,
  localizeChoreographyClip,
  parseChoreographyPackJson,
  serializeChoreographyPack,
  type OrdisChoreographyClip,
} from './ordisChoreographyPackModel';
import { useOrdisChoreographyPacks } from './useOrdisChoreographyPacks';

function readActiveProfile() {
  try {
    const store = parseStoredAssistantConfigStore(
      localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY),
      localStorage.getItem(ASSISTANT_CONFIG_STORAGE_KEY),
    );
    return getActiveAssistantProfile(store);
  } catch {
    return getActiveAssistantProfile(parseStoredAssistantConfigStore(null));
  }
}

export default function OrdisChoreographySettings() {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const lang: 'zh' | 'en' = en ? 'en' : 'zh';
  const L = (zh: string, english: string) => (en ? english : zh);

  const { clips, importClips, removeClip, clearAll, playClip } = useOrdisChoreographyPacks();
  const [idea, setIdea] = useState('');
  const [generating, setGenerating] = useState(false);
  const [copiedSpec, setCopiedSpec] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [jsonDraft, setJsonDraft] = useState('');
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleCopyProtocolSpec = async () => {
    const spec = buildLocalAiChoreographySpec(lang);
    try {
      await navigator.clipboard.writeText(spec);
      setCopiedSpec(true);
      setFeedback(
        L(
          '已复制 v1 动作协议提示词！可直接发给任意本地 AI（Claude / Cursor / Ollama / DeepSeek），把返回的 JSON 粘贴到下方导入。',
          'Copied v1 choreography protocol prompt! Paste it into any local or cloud AI, then import the JSON below.',
        ),
      );
      setErrorMsg('');
      setTimeout(() => setCopiedSpec(false), 2200);
    } catch {
      setJsonOpen(true);
      setJsonDraft(spec);
      setFeedback(L('请手动复制下方协议模板。', 'Please copy the protocol template below.'));
    }
  };

  const handleGenerateWithAi = async () => {
    const trimmed = idea.trim();
    if (!trimmed || generating) return;
    setGenerating(true);
    setFeedback('');
    setErrorMsg('');
    try {
      const profile = readActiveProfile();
      const [saved, envMap] = await Promise.all([
        listSavedAssistantKeyProfiles().catch(() => [] as string[]),
        listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>),
      ]);
      const hasSavedKey = saved.includes(profile.id) || Boolean(envMap[profile.id]);
      const check = validateAssistantConfig(profile, hasSavedKey);
      if (!check.ok) {
        const first = check.errors[0];
        throw new Error(first ? (en ? first.messageEn : first.messageZh) : 'AI not configured');
      }
      const { generateOrdisChoreographyClip } = await import('./assistantClient');
      const clip = await generateOrdisChoreographyClip({
        config: profile,
        profileId: profile.id,
        hasSavedKey,
        lang,
        idea: trimmed,
      });
      importClips([clip]);
      playClip(clip, en);
      setIdea('');
      const msg = L(
        `已生成并试演动作「${clip.name}」（${clip.steps.length} 拍）`,
        `Generated & playing "${clip.name}" (${clip.steps.length} beats)`,
      );
      setFeedback(msg);
      showSuccessToast(msg);
    } catch (err) {
      const msg = formatAssistantErrorMessage(err, lang);
      setErrorMsg(msg);
      showErrorToast(msg);
    } finally {
      setGenerating(false);
    }
  };

  const handleImportJsonText = (rawText: string) => {
    setFeedback('');
    setErrorMsg('');
    const parsed = parseChoreographyPackJson(rawText, 'custom');
    if (!parsed.ok) {
      setErrorMsg(parsed.error);
      showErrorToast(parsed.error);
      return;
    }
    importClips(parsed.clips);
    playClip(parsed.clips[0], en);
    setJsonDraft('');
    const msg = L(
      `成功导入 ${parsed.clips.length} 套动作并开始试演「${parsed.clips[0].name}」`,
      `Imported ${parsed.clips.length} clip(s) and playing "${parsed.clips[0].name}"`,
    );
    setFeedback(msg);
    showSuccessToast(msg);
  };

  const handleExportPack = () => {
    const exportTarget = clips.length > 0 ? clips : [...BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS];
    const json = serializeChoreographyPack(exportTarget);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ordis-choreography-pack.v1.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showSuccessToast(L('已导出动作包 JSON 文件', 'Exported choreography pack JSON'));
  };

  const handleImportFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      handleImportJsonText(text);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const renderClipRow = (clip: OrdisChoreographyClip, isBuiltin: boolean) => {
    const view = localizeChoreographyClip(clip, en);
    return (
      <div key={`${isBuiltin ? 'builtin' : 'custom'}-${clip.id}`} className="ordisChoreoCard">
        <div className="ordisChoreoCardMain">
          <div className="ordisChoreoCardHead">
            <strong>{view.title}</strong>
            <span className="ordisChoreoBadge">
              {clip.steps.length} {L('拍', 'beats')}
            </span>
            {!isBuiltin && (
              <span className="ordisChoreoBadge is-custom">
                {clip.source === 'ai' ? 'AI' : L('自定义', 'Custom')}
              </span>
            )}
          </div>
          {view.description && <small className="ordisChoreoDesc">{view.description}</small>}
          {view.triggers.length > 0 && (
            <div className="ordisChoreoTriggers">
              {view.triggers.map(t => (
                <span key={t} className="ordisChoreoTriggerChip">
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="ordisChoreoCardActions">
          <button
            type="button"
            className="ordisSettingsResetBtn"
            title={L('立即在 Ordis 上预览演出', 'Preview on live Ordis')}
            onClick={() => playClip(clip, en)}
          >
            <Play size={12} aria-hidden="true" />
            <span>{L('试演', 'Play')}</span>
          </button>
          {!isBuiltin && (
            <button
              type="button"
              className="ordisSettingsResetBtn is-danger"
              aria-label={L(`删除 ${view.title}`, `Delete ${view.title}`)}
              onClick={() => removeClip(clip.id)}
            >
              <Trash2 size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <section className="settingGroup ordisChoreoGroup">
      <div className="settingsSectionHeader">
        <h2>{L('自定义动作包与本地 AI 编排协议', 'Custom Choreography Packs & Local AI Protocol')}</h2>
        <div className="ordisFoundryHeaderActions">
          <button
            type="button"
            className="ordisSettingsResetBtn"
            onClick={() => void handleCopyProtocolSpec()}
          >
            {copiedSpec ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
            <span>
              {copiedSpec
                ? L('已复制协议', 'Copied Spec')
                : L('复制本地 AI 协议', 'Copy Local AI Spec')}
            </span>
          </button>
          <button
            type="button"
            className="ordisSettingsResetBtn"
            onClick={handleExportPack}
          >
            <Download size={12} aria-hidden="true" />
            <span>{L('导出 JSON', 'Export JSON')}</span>
          </button>
        </div>
      </div>

      <p className="settingsHint ordisChoreoLead">
        {L(
          '无需安装 SDK 或改代码：用上方已配好的 AI 一句话编排，或复制 v1 协议给任意本地 AI（Claude / Cursor / Ollama）生成 JSON 后导入。在对话中说出触发词或输入 /play <id> 即可零 token 触发。',
          'No SDK or code required: describe a sequence for your configured AI, or copy the v1 JSON protocol to any local AI (Claude / Cursor / Ollama) and import the output. Say any trigger word or /play <id> in chat for zero-token playback.',
        )}
      </p>

      <div className="ordisChoreoAiRow">
        <input
          type="text"
          className="ordisFoundrySearchInput"
          value={idea}
          onChange={e => setIdea(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleGenerateWithAi();
            }
          }}
          placeholder={L(
            '例：先好奇左右张望，再拿白金杂耍，最后撞一下屏幕并歪头道歉…',
            'e.g. Look around curiously, juggle Platinum, then bonk the screen and apologize…',
          )}
        />
        <button
          type="button"
          className="ordisAiPackRefreshBtn"
          disabled={generating || !idea.trim()}
          onClick={() => void handleGenerateWithAi()}
        >
          {generating ? (
            <Loader2 size={13} className="ordisSpin" aria-hidden="true" />
          ) : (
            <Sparkles size={13} aria-hidden="true" />
          )}
          <span>{generating ? L('编排中…', 'Choreographing…') : L('AI 生成动作', 'AI Generate')}</span>
        </button>
      </div>

      <div className="ordisChoreoImportBar">
        <button
          type="button"
          className="ordisSettingsResetBtn"
          onClick={() => setJsonOpen(v => !v)}
        >
          <Upload size={12} aria-hidden="true" />
          <span>{jsonOpen ? L('收起 JSON 导入框', 'Hide JSON Importer') : L('粘贴动作 JSON 导入', 'Paste JSON to Import')}</span>
        </button>
        <button
          type="button"
          className="ordisSettingsResetBtn"
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={12} aria-hidden="true" />
          <span>{L('选择 .json 文件', 'Import .json File')}</span>
        </button>
        {clips.length > 0 && (
          <button
            type="button"
            className="ordisSettingsResetBtn is-danger"
            onClick={clearAll}
          >
            <Trash2 size={12} aria-hidden="true" />
            <span>{L('清空自定义动作', 'Clear Custom')}</span>
          </button>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json,text/plain"
          style={{ display: 'none' }}
          onChange={e => {
            const file = e.target.files?.[0] ?? null;
            e.target.value = '';
            void handleImportFile(file);
          }}
        />
      </div>

      {jsonOpen && (
        <div className="ordisChoreoJsonBox">
          <textarea
            rows={5}
            className="ordisChoreoTextarea"
            value={jsonDraft}
            onChange={e => setJsonDraft(e.target.value)}
            placeholder={L(
              '在此粘贴由本地 AI 生成的 tennoledger.ordis-choreography.v1 JSON（支持包含 ```json 代码块）…',
              'Paste tennoledger.ordis-choreography.v1 JSON here (markdown ```json fences accepted)…',
            )}
          />
          <div className="ordisChoreoJsonFooter">
            <button
              type="button"
              className="ordisAiPackRefreshBtn"
              disabled={!jsonDraft.trim()}
              onClick={() => handleImportJsonText(jsonDraft)}
            >
              <Upload size={12} aria-hidden="true" />
              <span>{L('校验并导入试演', 'Validate & Import')}</span>
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <p className="settingsHint ordisAiPackFeedback" role="status">
          {feedback}
        </p>
      )}
      {errorMsg && (
        <p className="settingsHint ordisAiPackError" role="alert">
          {errorMsg}
        </p>
      )}

      <details className="ordisWebSearchDetails" style={{ marginTop: 8 }}>
        <summary>
          <span className="ordisWebSearchSummaryLeft">
            <strong>
              {L(
                `动作清单预览（自定义 ${clips.length} 套 · 内置 ${BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS.length} 套）`,
                `Clip Library (${clips.length} custom · ${BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS.length} built-in)`,
              )}
            </strong>
            <small>{L('点击展开试演或删除', 'Expand to preview or remove')}</small>
          </span>
        </summary>
        <div className="ordisChoreoList">
          {clips.map(clip => renderClipRow(clip, false))}
          {BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS.map(clip => renderClipRow(clip, true))}
        </div>
      </details>
    </section>
  );
}
