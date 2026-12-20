// =====================================================================
// RedijaApp — Serviço Google Picker API (Autorização de Arquivos Compartilhados)
// =====================================================================
//
// Sob o escopo mínimo `drive.file`, o RedijaApp só consegue ler/gravar arquivos
// criados pelo próprio app OU explicitamente selecionados pelo usuário via Google Picker.
// Quando um convidado abre `/abrir?file=<id>` pela primeira vez, o Drive retorna 403/404;
// este serviço carrega `https://apis.google.com/js/api.js` sob demanda e abre o Google Picker
// filtrado para arquivos compartilhados, concedendo permissão `drive.file` ao arquivo escolhido.

const GAPI_SCRIPT_SRC = 'https://apis.google.com/js/api.js';

export interface GooglePickerConfig {
  apiKey: string;
  appId: string;
}

export interface PickedDriveFile {
  id: string;
  name: string;
}

interface GooglePickerApi {
  Action: { PICKED: string; CANCEL: string };
  Response: { ACTION: string; DOCUMENTS: string };
  Document: { ID: string; NAME: string };
  ViewId: { DOCS: string };
  DocsViewMode?: { LIST: string; GRID: string };
  Feature: { NAV_HIDDEN: string };
  DocsView: new (viewId?: string) => {
    setIncludeFolders: (include: boolean) => unknown;
    setSelectFolderEnabled: (enabled: boolean) => unknown;
    setOwnedByMe?: (ownedByMe: boolean) => unknown;
    setMode?: (mode: string) => unknown;
    setQuery?: (query: string) => unknown;
  };
  PickerBuilder: new () => {
    setOAuthToken: (token: string) => unknown;
    setDeveloperKey: (key: string) => unknown;
    setAppId: (appId: string) => unknown;
    setTitle: (title: string) => unknown;
    setLocale: (locale: string) => unknown;
    addView: (view: unknown) => unknown;
    setCallback: (cb: (data: Record<string, unknown>) => void) => unknown;
    build: () => { setVisible: (visible: boolean) => void };
  };
}

type WindowWithGooglePicker = Omit<Window, 'google'> & {
  gapi?: {
    load: (api: string, opts: { callback: () => void; onerror?: () => void }) => void;
  };
  google?: {
    picker?: GooglePickerApi;
  };
};

export function getGooglePickerConfig(): GooglePickerConfig | null {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const apiKey = env?.VITE_GOOGLE_API_KEY?.trim() || '';
  const appId = env?.VITE_GOOGLE_APP_ID?.trim() || '';
  if (!apiKey || !appId) return null;
  return { apiKey, appId };
}

export function isGooglePickerConfigured(): boolean {
  return getGooglePickerConfig() !== null;
}

let pickerLoadPromise: Promise<GooglePickerApi> | null = null;

function loadGooglePickerApi(): Promise<GooglePickerApi> {
  const win = window as unknown as WindowWithGooglePicker;
  if (win.google?.picker) {
    return Promise.resolve(win.google.picker);
  }
  if (pickerLoadPromise) return pickerLoadPromise;

  pickerLoadPromise = new Promise<GooglePickerApi>((resolve, reject) => {
    const loadPickerModule = () => {
      if (!win.gapi) {
        pickerLoadPromise = null;
        reject(new Error('Google API (gapi) não carregou corretamente.'));
        return;
      }
      win.gapi.load('picker', {
        callback: () => {
          if (win.google?.picker) {
            resolve(win.google.picker);
          } else {
            pickerLoadPromise = null;
            reject(new Error('Módulo Google Picker indisponível.'));
          }
        },
        onerror: () => {
          pickerLoadPromise = null;
          reject(new Error('Falha ao carregar o seletor de arquivos do Google Drive.'));
        },
      });
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${GAPI_SCRIPT_SRC}"]`,
    );
    if (existingScript) {
      if (win.gapi) {
        loadPickerModule();
      } else {
        existingScript.addEventListener('load', loadPickerModule, { once: true });
        existingScript.addEventListener(
          'error',
          () => {
            pickerLoadPromise = null;
            reject(new Error('Não foi possível baixar o script do Google Picker.'));
          },
          { once: true },
        );
      }
      return;
    }

    const script = document.createElement('script');
    script.src = GAPI_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = loadPickerModule;
    script.onerror = () => {
      pickerLoadPromise = null;
      reject(new Error('Não foi possível baixar o script do Google Picker.'));
    };
    document.head.appendChild(script);
  });

  return pickerLoadPromise;
}

/**
 * Abre o Google Picker para o usuário selecionar o arquivo `.redija` compartilhado,
 * concedendo acesso `drive.file` ao RedijaApp. Retorna `null` se o usuário cancelar.
 */
export async function openGoogleDriveFilePicker(
  accessToken: string,
  options: { query?: string; title?: string } = {},
): Promise<PickedDriveFile | null> {
  const config = getGooglePickerConfig();
  if (!config) {
    throw new Error(
      'Google Picker ainda não configurado neste ambiente (defina VITE_GOOGLE_API_KEY e VITE_GOOGLE_APP_ID).',
    );
  }

  const pickerApi = await loadGooglePickerApi();

  return new Promise<PickedDriveFile | null>((resolve) => {
    const sharedView = new pickerApi.DocsView(pickerApi.ViewId.DOCS);
    sharedView.setIncludeFolders(true);
    sharedView.setSelectFolderEnabled(false);
    sharedView.setOwnedByMe?.(false);
    if (pickerApi.DocsViewMode?.LIST) {
      sharedView.setMode?.(pickerApi.DocsViewMode.LIST);
    }
    if (options.query) {
      sharedView.setQuery?.(options.query);
    }

    const allView = new pickerApi.DocsView(pickerApi.ViewId.DOCS);
    allView.setIncludeFolders(true);
    allView.setSelectFolderEnabled(false);
    if (pickerApi.DocsViewMode?.LIST) {
      allView.setMode?.(pickerApi.DocsViewMode.LIST);
    }
    if (options.query) {
      allView.setQuery?.(options.query);
    }

    const builder = new pickerApi.PickerBuilder();
    builder.setOAuthToken(accessToken);
    builder.setDeveloperKey(config.apiKey);
    builder.setAppId(config.appId);
    builder.setLocale('pt-BR');
    builder.setTitle(options.title || 'Selecione o arquivo .redija compartilhado com você');
    builder.addView(sharedView);
    builder.addView(allView);
    builder.setCallback((data: Record<string, unknown>) => {
      const action = data[pickerApi.Response.ACTION];
      if (action === pickerApi.Action.PICKED) {
        const docs = data[pickerApi.Response.DOCUMENTS] as Array<Record<string, unknown>> | undefined;
        const first = docs?.[0];
        const id = typeof first?.[pickerApi.Document.ID] === 'string' ? (first[pickerApi.Document.ID] as string) : '';
        const name =
          typeof first?.[pickerApi.Document.NAME] === 'string' ? (first[pickerApi.Document.NAME] as string) : '';
        resolve(id ? { id, name } : null);
      } else if (action === pickerApi.Action.CANCEL) {
        resolve(null);
      }
    });

    builder.build().setVisible(true);
  });
}
