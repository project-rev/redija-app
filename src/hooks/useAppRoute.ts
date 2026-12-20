import { useState, useEffect, useCallback } from 'react';
import { scrollBehavior } from '@/core/motion';

export type AppRoute = 'app' | 'docs' | 'modelos' | 'read' | 'open-shared';

export interface ResolvedAppRoute {
  route: AppRoute;
  sectionId?: string;
  /** Trabalho aberto no editor (`/?p=<id>`). Sem ele, o app mostra a Home. */
  projectId?: string;
  /** ID do arquivo público na rota `/ler/:fileId`. */
  readFileId?: string;
  /** Slug da página pública de modelo (`/modelos/<slug>`). */
  modelSlug?: string;
  /** Slug de modelo institucional pendente para criação automática (`/?modelo=<slug>`). */
  pendingModelSlug?: string;
  /** ID do arquivo no Google Drive para abertura compartilhada (`/abrir?file=<id>`). */
  sharedFileId?: string;
}

const VALID_DOCS_PATH_PREFIX = /^\/docs(?:\/([^/]+))?\/?$/i;
const VALID_READ_PATH_PREFIX = /^\/ler(?:\/([^/]+))?\/?$/i;
const VALID_MODELS_PATH_PREFIX = /^\/modelos(?:\/([^/]+))?\/?$/i;
const VALID_OPEN_SHARED_PATH = /^\/abrir\/?$/i;
const PROJECT_PARAM = 'p';
const MODEL_PARAM = 'modelo';

export function resolveRouteFromLocation(
  pathname: string,
  search: string,
  hash: string,
): ResolvedAppRoute {
  const cleanHash = hash.replace(/^#/, '').trim();
  const params = new URLSearchParams(search);
  const readMatch = pathname.match(VALID_READ_PATH_PREFIX);
  if (readMatch) {
    let readFileId: string | undefined;
    if (readMatch[1]) {
      try {
        readFileId = decodeURIComponent(readMatch[1]).trim() || undefined;
      } catch {
        readFileId = undefined;
      }
    }
    return {
      route: 'read',
      readFileId,
    };
  }

  if (VALID_OPEN_SHARED_PATH.test(pathname)) {
    const sharedFileId = params.get('file')?.trim() || undefined;
    return {
      route: 'open-shared',
      sharedFileId,
    };
  }

  const modelsMatch = pathname.match(VALID_MODELS_PATH_PREFIX);
  if (modelsMatch) {
    const modelSlug = modelsMatch[1] ? decodeURIComponent(modelsMatch[1]).trim() : undefined;
    return modelSlug ? { route: 'modelos', modelSlug } : { route: 'modelos' };
  }

  const pathMatch = pathname.match(VALID_DOCS_PATH_PREFIX);

  if (pathMatch) {
    const subSection = pathMatch[1] ? decodeURIComponent(pathMatch[1]) : undefined;
    const sectionFromHash = cleanHash.startsWith('docs:')
      ? cleanHash.slice(5)
      : cleanHash || undefined;
    return {
      route: 'docs',
      sectionId: subSection || sectionFromHash,
    };
  }

  const viewParam = params.get('view');
  if (params.has('docs') || viewParam === 'docs') {
    return {
      route: 'docs',
      sectionId: params.get('section') || cleanHash || undefined,
    };
  }

  if (cleanHash === 'docs' || cleanHash.startsWith('docs:')) {
    return {
      route: 'docs',
      sectionId: cleanHash.startsWith('docs:') ? cleanHash.slice(5) : undefined,
    };
  }

  const projectId = params.get(PROJECT_PARAM)?.trim() || undefined;
  const pendingModelSlug = params.get(MODEL_PARAM)?.trim().toLowerCase() || undefined;
  return {
    route: 'app',
    ...(projectId ? { projectId } : {}),
    ...(pendingModelSlug ? { pendingModelSlug } : {}),
  };
}

function readCurrentLocation(): ResolvedAppRoute {
  if (typeof window === 'undefined') {
    return { route: 'app' };
  }
  return resolveRouteFromLocation(
    window.location.pathname,
    window.location.search,
    window.location.hash,
  );
}

export function useAppRoute() {
  const [locationState, setLocationState] = useState<ResolvedAppRoute>(readCurrentLocation);

  useEffect(() => {
    const handleRouteChange = () => {
      setLocationState(readCurrentLocation());
    };

    window.addEventListener('popstate', handleRouteChange);
    window.addEventListener('hashchange', handleRouteChange);
    return () => {
      window.removeEventListener('popstate', handleRouteChange);
      window.removeEventListener('hashchange', handleRouteChange);
    };
  }, []);

  const navigateTo = useCallback((target: '/' | '/docs', sectionId?: string) => {
    const nextUrl = target === '/docs' && sectionId ? `/docs#${sectionId}` : target;
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', nextUrl);
      setLocationState({
        route: target === '/docs' ? 'docs' : 'app',
        sectionId,
      });

      if (target === '/docs' && sectionId) {
        requestAnimationFrame(() => {
          document
            .getElementById(sectionId)
            ?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
        });
      } else {
        window.scrollTo({ top: 0, behavior: scrollBehavior() });
      }
    }
  }, []);

  /** Abre um trabalho no editor (entra no histórico: o botão Voltar retorna à Home). */
  const openProjectRoute = useCallback((projectId: string, options?: { replace?: boolean }) => {
    if (typeof window === 'undefined') return;
    const url = `/?${PROJECT_PARAM}=${encodeURIComponent(projectId)}`;
    if (options?.replace) window.history.replaceState({}, '', url);
    else window.history.pushState({}, '', url);
    setLocationState({ route: 'app', projectId });
  }, []);

  /** Volta para a Home (lista de trabalhos). */
  const goHomeRoute = useCallback((options?: { replace?: boolean }) => {
    if (typeof window === 'undefined') return;
    if (options?.replace) window.history.replaceState({}, '', '/');
    else window.history.pushState({}, '', '/');
    setLocationState({ route: 'app' });
  }, []);

  /** Navega para o catálogo público `/modelos` ou para um modelo específico `/modelos/<slug>`. */
  const navigateToModels = useCallback((slug?: string) => {
    if (typeof window === 'undefined') return;
    const cleanSlug = slug?.trim();
    const nextUrl = cleanSlug ? `/modelos/${encodeURIComponent(cleanSlug)}` : '/modelos';
    window.history.pushState({}, '', nextUrl);
    setLocationState(cleanSlug ? { route: 'modelos', modelSlug: cleanSlug } : { route: 'modelos' });
    window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }, []);

  /** Abre o app com intenção de criar um projeto a partir de um modelo institucional (`/?modelo=<slug>`). */
  const useModelRoute = useCallback((slug: string) => {
    if (typeof window === 'undefined') return;
    const cleanSlug = slug.trim().toLowerCase();
    const nextUrl = `/?${MODEL_PARAM}=${encodeURIComponent(cleanSlug)}`;
    window.history.pushState({}, '', nextUrl);
    setLocationState({ route: 'app', pendingModelSlug: cleanSlug });
    window.scrollTo({ top: 0, behavior: scrollBehavior() });
  }, []);

  return {
    route: locationState.route,
    sectionId: locationState.sectionId,
    projectId: locationState.projectId,
    readFileId: locationState.readFileId,
    modelSlug: locationState.modelSlug,
    pendingModelSlug: locationState.pendingModelSlug,
    sharedFileId: locationState.sharedFileId,
    navigateTo,
    openProjectRoute,
    goHomeRoute,
    navigateToModels,
    useModelRoute,
  };
}
