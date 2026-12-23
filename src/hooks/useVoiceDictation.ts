// =====================================================================
// RedijaApp — Hook de Ditado por Voz e Formalização com IA (RDJ-12)
// =====================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@/components/ui/toastStore';
import {
  getActiveDictationTarget,
  setActiveDictationBlockId,
} from '@/core/dictation/activeBlockEditorRegistry';
import {
  applySpokenPunctuation,
  formatSegmentForInsertion,
} from '@/core/dictation/speechPunctuation';
import {
  isDictationPrivacyAccepted,
  isSpeechRecognitionSupported,
  markDictationPrivacyAccepted,
  startSpeechRecognitionSession,
  type ActiveDictationController,
  type DictationErrorInfo,
} from '@/core/dictation/speechRecognitionClient';
import {
  formalizeDictatedText,
  loadLocalAiConfig,
  subscribeLocalAiConfig,
  type LocalAiConfig,
} from '@/core/dictation/formalizeAiClient';

export interface LastDictatedSession {
  blockId: string;
  startPos: number;
  endPos: number;
  text: string;
}

export interface FormalizeProposal {
  blockId: string;
  startPos: number;
  endPos: number;
  originalText: string;
  suggestedText: string;
}

export function useVoiceDictation() {
  const isSupported = isSpeechRecognitionSupported();
  const [isRecording, setIsRecording] = useState(false);
  const [recordingBlockId, setRecordingBlockId] = useState<string | null>(null);
  const [interimText, setInterimText] = useState('');
  const [dictationError, setDictationError] = useState<DictationErrorInfo | null>(null);
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false);
  const [isUnsupportedModalOpen, setIsUnsupportedModalOpen] = useState(false);
  const [lastSession, setLastSession] = useState<LastDictatedSession | null>(null);

  const [aiConfig, setAiConfig] = useState<LocalAiConfig | null>(() => loadLocalAiConfig());
  const [isAiSetupModalOpen, setIsAiSetupModalOpen] = useState(false);
  const [pendingFormalizeAfterSetup, setPendingFormalizeAfterSetup] = useState(false);
  const [isFormalizing, setIsFormalizing] = useState(false);
  const [formalizeProposal, setFormalizeProposal] = useState<FormalizeProposal | null>(null);

  const controllerRef = useRef<ActiveDictationController | null>(null);
  const pendingTargetBlockIdRef = useRef<string | null>(null);
  const sessionAccRef = useRef<{
    blockId: string;
    startPos: number | null;
    endPos: number | null;
    text: string;
  } | null>(null);

  useEffect(() => {
    return subscribeLocalAiConfig(() => {
      setAiConfig(loadLocalAiConfig());
    });
  }, []);

  const stopDictation = useCallback(() => {
    if (controllerRef.current) {
      const ctrl = controllerRef.current;
      controllerRef.current = null;
      ctrl.stop();
    }
    setIsRecording(false);
    setInterimText('');
  }, []);

  // Parar o ditado ao pressionar Esc em qualquer lugar (RDJ-12.1 Cenário 3)
  useEffect(() => {
    if (!isRecording) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        stopDictation();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isRecording, stopDictation]);

  // Limpa sessão ativa ao desmontar o editor
  useEffect(() => {
    return () => {
      controllerRef.current?.stop();
      controllerRef.current = null;
    };
  }, []);

  const launchRecognition = useCallback((preferredBlockId?: string | null) => {
    const target = getActiveDictationTarget(preferredBlockId);
    if (!target) {
      toast.info('Clique em um parágrafo de texto antes de iniciar o ditado.');
      return;
    }

    target.focus();
    setActiveDictationBlockId(target.blockId);
    setDictationError(null);
    setFormalizeProposal(null);
    setLastSession(null);
    sessionAccRef.current = {
      blockId: target.blockId,
      startPos: null,
      endPos: null,
      text: '',
    };

    const ctrl = startSpeechRecognitionSession({
      onInterim: (rawInterim) => {
        setInterimText(applySpokenPunctuation(rawInterim));
      },
      onFinalSegment: (rawFinal) => {
        const activeTarget = getActiveDictationTarget(sessionAccRef.current?.blockId) ?? target;
        const charBefore = activeTarget.getCharBeforeCursor();
        const formatted = formatSegmentForInsertion(rawFinal, charBefore);
        if (!formatted) return;

        const receipt = activeTarget.insertDictatedText(formatted);
        if (!receipt) return;

        const acc = sessionAccRef.current;
        if (!acc || acc.blockId !== receipt.blockId) {
          sessionAccRef.current = {
            blockId: receipt.blockId,
            startPos: receipt.fromPos,
            endPos: receipt.toPos,
            text: receipt.insertedPlainText,
          };
        } else {
          acc.startPos =
            acc.startPos === null ? receipt.fromPos : Math.min(acc.startPos, receipt.fromPos);
          acc.endPos = receipt.toPos;
          acc.text = `${acc.text}${receipt.insertedPlainText}`;
        }

        const currentAcc = sessionAccRef.current;
        if (
          currentAcc &&
          currentAcc.startPos !== null &&
          currentAcc.endPos !== null &&
          currentAcc.text.trim().length > 0
        ) {
          setLastSession({
            blockId: currentAcc.blockId,
            startPos: currentAcc.startPos,
            endPos: currentAcc.endPos,
            text: currentAcc.text.trim(),
          });
        }
      },
      onError: (errInfo) => {
        controllerRef.current = null;
        setIsRecording(false);
        setInterimText('');
        setDictationError(errInfo);
      },
      onStop: () => {
        controllerRef.current = null;
        setIsRecording(false);
        setInterimText('');
      },
    });

    if (ctrl) {
      controllerRef.current = ctrl;
      setRecordingBlockId(target.blockId);
      setIsRecording(true);
    }
  }, []);

  const requestStartDictation = useCallback(
    (preferredBlockId?: string | null) => {
      if (isRecording) {
        stopDictation();
        return;
      }

      if (!isSpeechRecognitionSupported()) {
        setIsUnsupportedModalOpen(true);
        return;
      }

      if (!isDictationPrivacyAccepted()) {
        pendingTargetBlockIdRef.current = preferredBlockId ?? null;
        setIsPrivacyModalOpen(true);
        return;
      }

      launchRecognition(preferredBlockId);
    },
    [isRecording, stopDictation, launchRecognition],
  );

  const confirmPrivacyAndStart = useCallback(() => {
    markDictationPrivacyAccepted();
    setIsPrivacyModalOpen(false);
    const preferred = pendingTargetBlockIdRef.current;
    pendingTargetBlockIdRef.current = null;
    launchRecognition(preferred);
  }, [launchRecognition]);

  const executeFormalization = useCallback(
    async (session: LastDictatedSession, config: LocalAiConfig) => {
      setIsFormalizing(true);
      try {
        // Garantia estrita de privacidade (RDJ-12.2): envia SOMENTE `session.text`
        const suggested = await formalizeDictatedText(session.text, config);
        setFormalizeProposal({
          blockId: session.blockId,
          startPos: session.startPos,
          endPos: session.endPos,
          originalText: session.text,
          suggestedText: suggested,
        });
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Não foi possível formalizar o trecho ditado.';
        toast.error(msg);
      } finally {
        setIsFormalizing(false);
      }
    },
    [],
  );

  const handleClickFormalize = useCallback(() => {
    if (!lastSession || !lastSession.text.trim()) return;
    if (isRecording) {
      stopDictation();
    }
    const currentConfig = loadLocalAiConfig();
    if (!currentConfig) {
      setPendingFormalizeAfterSetup(true);
      setIsAiSetupModalOpen(true);
      return;
    }
    void executeFormalization(lastSession, currentConfig);
  }, [lastSession, isRecording, stopDictation, executeFormalization]);

  const handleAiConfigSaved = useCallback(
    (savedConfig: LocalAiConfig) => {
      setAiConfig(savedConfig);
      setIsAiSetupModalOpen(false);
      if (pendingFormalizeAfterSetup && lastSession) {
        setPendingFormalizeAfterSetup(false);
        void executeFormalization(lastSession, savedConfig);
      }
    },
    [pendingFormalizeAfterSetup, lastSession, executeFormalization],
  );

  const handleAcceptFormalization = useCallback(() => {
    if (!formalizeProposal) return;
    const target = getActiveDictationTarget(formalizeProposal.blockId);
    if (target) {
      const ok = target.replaceTextRange(
        formalizeProposal.startPos,
        formalizeProposal.endPos,
        formalizeProposal.suggestedText,
      );
      if (ok) {
        toast.success('Trecho ditado substituído pela versão acadêmica.');
      }
    }
    setFormalizeProposal(null);
    setLastSession(null);
  }, [formalizeProposal]);

  const handleRejectFormalization = useCallback(() => {
    setFormalizeProposal(null);
  }, []);

  const dismissLastSession = useCallback(() => {
    setLastSession(null);
  }, []);

  return {
    isSupported,
    isRecording,
    recordingBlockId,
    interimText,
    dictationError,
    clearDictationError: () => setDictationError(null),
    isPrivacyModalOpen,
    closePrivacyModal: () => setIsPrivacyModalOpen(false),
    confirmPrivacyAndStart,
    isUnsupportedModalOpen,
    closeUnsupportedModal: () => setIsUnsupportedModalOpen(false),
    requestStartDictation,
    stopDictation,
    lastSession,
    dismissLastSession,
    aiConfig,
    isAiSetupModalOpen,
    openAiSetupModal: () => {
      setPendingFormalizeAfterSetup(false);
      setIsAiSetupModalOpen(true);
    },
    closeAiSetupModal: () => {
      setPendingFormalizeAfterSetup(false);
      setIsAiSetupModalOpen(false);
    },
    handleAiConfigSaved,
    isFormalizing,
    handleClickFormalize,
    formalizeProposal,
    handleAcceptFormalization,
    handleRejectFormalization,
  };
}
