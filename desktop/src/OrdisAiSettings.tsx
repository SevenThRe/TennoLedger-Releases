import AiMcpSection from './settings/ai/AiMcpSection';
import AiMemoryGoalsSection from './settings/ai/AiMemoryGoalsSection';
import AiPerceptionSection from './settings/ai/AiPerceptionSection';
import AiProvidersSection from './settings/ai/AiProvidersSection';

export type OrdisAiSettingsSection = 'all' | 'perception' | 'ai' | 'memory' | 'mcp';

export default function OrdisAiSettings({
  section = 'all',
}: {
  section?: OrdisAiSettingsSection;
} = {}) {
  const showAiSections = section === 'all' || section === 'ai';
  const showMemorySections = section === 'all' || section === 'memory';
  const showPerceptionSection = section === 'all' || section === 'perception';
  const showMcpSection = section === 'all' || section === 'mcp';

  return (
    <>
      {showAiSections && <AiProvidersSection />}
      {showMemorySections && <AiMemoryGoalsSection />}
      {showPerceptionSection && <AiPerceptionSection />}
      {showMcpSection && <AiMcpSection />}
    </>
  );
}
