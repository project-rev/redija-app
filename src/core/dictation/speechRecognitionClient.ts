// =====================================================================
// RedijaApp — Cliente Web Speech API em pt-BR (RDJ-12.1)
// =====================================================================

export type DictationErrorKind =
  'mic-blocked' | 'no-microphone' | 'unsupported' | 'network' | 'unknown';

export interface DictationErrorInfo {
  kind: DictationErrorKind;
  rawCode?: string;
  message: string;
}

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

export interface SpeechRecognitionInstanceLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export type SpeechRecognitionConstructorLike = new () => SpeechRecognitionInstanceLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructorLike;
    webkitSpeechRecognition?: SpeechRecognitionConstructorLike;
  }
}

const PRIVACY_ACCEPTED_STORAGE_KEY = 'redija:dictation_privacy_accepted_v1';

export function getSpeechRecognitionConstructor(): SpeechRecognitionConstructorLike | null {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionConstructor() !== null;
}

export function isDictationPrivacyAccepted(): boolean {
  try {
    return localStorage.getItem(PRIVACY_ACCEPTED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function markDictationPrivacyAccepted(): void {
  try {
    localStorage.setItem(PRIVACY_ACCEPTED_STORAGE_KEY, 'true');
  } catch {
    // Ignora se localStorage estiver bloqueado
  }
}

export function classifySpeechError(errorCode: string): DictationErrorInfo {
  const code = (errorCode || '').toLowerCase();
  if (code === 'not-allowed' || code === 'service-not-allowed') {
    return {
      kind: 'mic-blocked',
      rawCode: code,
      message:
        'O acesso ao microfone está bloqueado. Clique no ícone de cadeado ou permissões ao lado do endereço do site no navegador, permita o uso do Microfone e tente novamente.',
    };
  }
  if (code === 'audio-capture') {
    return {
      kind: 'no-microphone',
      rawCode: code,
      message:
        'Nenhum microfone ativo foi encontrado. Conecte um microfone e verifique as configurações de som do sistema.',
    };
  }
  if (code === 'network') {
    return {
      kind: 'network',
      rawCode: code,
      message:
        'Falha de rede no reconhecimento de voz do navegador. Verifique sua conexão com a internet.',
    };
  }
  return {
    kind: 'unknown',
    rawCode: code,
    message: 'Não foi possível continuar o ditado por voz. Tente iniciar novamente.',
  };
}

export interface StartDictationCallbacks {
  onInterim: (interimText: string) => void;
  onFinalSegment: (rawFinalTranscript: string) => void;
  onError: (error: DictationErrorInfo) => void;
  onStop: () => void;
}

export interface ActiveDictationController {
  stop: () => void;
}

export function startSpeechRecognitionSession(
  callbacks: StartDictationCallbacks,
): ActiveDictationController | null {
  const Ctor = getSpeechRecognitionConstructor();
  if (!Ctor) {
    callbacks.onError({
      kind: 'unsupported',
      message:
        'Seu navegador não oferece suporte ao reconhecimento de voz nativo. Use o Google Chrome ou o Microsoft Edge para ditar.',
    });
    return null;
  }

  const recognition = new Ctor();
  recognition.lang = 'pt-BR';
  recognition.continuous = true;
  recognition.interimResults = true;

  let stoppedManually = false;

  recognition.onresult = (event: SpeechRecognitionEventLike) => {
    let interimAcc = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      const transcript = res?.[0]?.transcript ?? '';
      if (!transcript) continue;
      if (res.isFinal) {
        callbacks.onInterim('');
        callbacks.onFinalSegment(transcript);
      } else {
        interimAcc += transcript;
      }
    }
    if (interimAcc) {
      callbacks.onInterim(interimAcc);
    }
  };

  recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
    const code = (event.error || '').toLowerCase();
    // "no-speech" ou "aborted" quando o próprio usuário parou não são erros bloqueantes
    if (code === 'aborted' && stoppedManually) {
      return;
    }
    if (code === 'no-speech') {
      return;
    }
    callbacks.onInterim('');
    callbacks.onError(classifySpeechError(code));
  };

  recognition.onend = () => {
    callbacks.onInterim('');
    callbacks.onStop();
  };

  try {
    recognition.start();
  } catch (err) {
    callbacks.onError({
      kind: 'unknown',
      message: err instanceof Error ? err.message : 'Não foi possível iniciar o microfone.',
    });
    return null;
  }

  return {
    stop: () => {
      stoppedManually = true;
      callbacks.onInterim('');
      try {
        recognition.stop();
      } catch {
        callbacks.onStop();
      }
    },
  };
}
