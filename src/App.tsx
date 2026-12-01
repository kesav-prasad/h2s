import { CommandShell } from '@/components/CommandShell';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { useMissionState } from '@/hooks/useMissionState';
import { AssessmentReportsPage } from '@/pages/AssessmentReportsPage';
import { DisasterMemoryPage } from '@/pages/DisasterMemoryPage';
import { ImageIntelligencePage } from '@/pages/ImageIntelligencePage';
import { MissionControlPage } from '@/pages/MissionControlPage';
import { NextBestViewPage } from '@/pages/NextBestViewPage';
import { RescueIntelligencePage } from '@/pages/RescueIntelligencePage';
import { ResourceSimulatorPage } from '@/pages/ResourceSimulatorPage';
import { UncertaintyIntelligencePage } from '@/pages/UncertaintyIntelligencePage';

export function App() {
  const state = useMissionState();

  function renderActivePage() {
    switch (state.activePage) {
      case 'mission-control':
        return (
          <MissionControlPage
            mission={state.mission}
            metrics={state.metrics}
            sectors={state.sectors}
            detections={state.detections}
            nbvRecommendations={state.nbvRecommendations}
            aiActivity={state.aiActivity}
            timeline={state.timeline}
            selectedSectorId={state.selectedSectorId}
            onSelectSector={state.setSelectedSectorId}
            onNavigate={state.setActivePage}
            onInspectSector={state.navigateToSectorInvestigation}
          />
        );
      case 'image-intelligence':
        return (
          <ImageIntelligencePage
            observations={state.observations}
            detections={state.detections}
            sectors={state.sectors}
            selectedSectorId={state.selectedSectorId}
            latestGeminiAnalysis={state.latestGeminiAnalysis}
            onAnalysisComplete={state.ingestGeminiAnalysis}
            onPromoteNbvTarget={state.promoteNbvTarget}
            onNavigate={state.setActivePage}
          />
        );
      case 'disaster-memory':
        return (
          <DisasterMemoryPage
            memoryRecords={state.memoryRecords}
            integrationStatus={state.integrationStatus}
          />
        );
      case 'uncertainty-intelligence':
        return (
          <UncertaintyIntelligencePage
            sectors={state.sectors}
            detections={state.detections}
            nbvRecommendations={state.nbvRecommendations}
            onInspectSector={state.navigateToSectorInvestigation}
          />
        );
      case 'next-best-view':
        return (
          <NextBestViewPage
            mission={state.mission}
            sectors={state.sectors}
            nbvRecommendations={state.nbvRecommendations}
            selectedSectorId={state.selectedSectorId}
            onSelectSector={state.setSelectedSectorId}
            onUpdateNbvStatus={state.updateNbvStatus}
          />
        );
      case 'rescue-intelligence':
        return (
          <RescueIntelligencePage
            rescueTargets={state.rescueTargets}
            detections={state.detections}
            observations={state.observations}
            simParams={state.simParams}
            onInspectSector={state.navigateToSectorInvestigation}
            onNavigate={state.setActivePage}
          />
        );
      case 'resource-simulator':
        return (
          <ResourceSimulatorPage
            sectors={state.sectors}
            nbvRecommendations={state.nbvRecommendations}
            simParams={state.simParams}
            onChangeSimParams={state.setSimParams}
          />
        );
      case 'assessment-reports':
        return (
          <AssessmentReportsPage
            mission={state.mission}
            metrics={state.metrics}
            reports={state.reports}
            nbvRecommendations={state.nbvRecommendations}
          />
        );
    }
  }

  return (
    <ErrorBoundary>
      <CommandShell
        activePage={state.activePage}
        onSelectPage={state.setActivePage}
        mission={state.mission}
        integrationStatus={state.integrationStatus}
        isRefreshingIntegrations={state.isCheckingIntegrations}
        onRefreshIntegrations={state.refreshIntegrations}
      >
        {renderActivePage()}
      </CommandShell>
    </ErrorBoundary>
  );
}

export default App;
