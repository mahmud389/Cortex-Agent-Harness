import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

export type CortexLang = 'en' | 'bn' | 'es';

export interface LanguageOption {
  code: CortexLang;
  label: string;
  nativeLabel: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'bn', label: 'Bangla', nativeLabel: 'বাংলা' },
  { code: 'es', label: 'Spanish', nativeLabel: 'Español' },
];

type TranslationKey =
  | 'nav.group.workspace'
  | 'nav.group.engineering'
  | 'nav.group.system'
  | 'nav.overview'
  | 'nav.playground'
  | 'nav.studio'
  | 'nav.hub'
  | 'nav.terminal'
  | 'nav.vm'
  | 'nav.files'
  | 'nav.browser'
  | 'nav.agents'
  | 'nav.intelligence'
  | 'nav.security'
  | 'nav.observability'
  | 'nav.library'
  | 'nav.explore'
  | 'nav.oauth'
  | 'nav.history'
  | 'nav.newWorkspace'
  | 'nav.filterPlaceholder'
  | 'nav.language'
  | 'dock.home'
  | 'dock.ai'
  | 'dock.ide'
  | 'dock.vm'
  | 'dock.mcp'
  | 'dock.menu'
  | 'playground.title'
  | 'playground.subtitle'
  | 'playground.provider'
  | 'playground.model'
  | 'playground.apiKey'
  | 'playground.validate'
  | 'playground.validating'
  | 'playground.validated'
  | 'playground.clearKey'
  | 'playground.baseUrl'
  | 'playground.customHeader'
  | 'playground.promptPlaceholder'
  | 'playground.send'
  | 'playground.stop'
  | 'playground.toolsParity'
  | 'playground.liveLogs'
  | 'playground.artifacts'
  | 'playground.preview'
  | 'playground.emptyTitle'
  | 'playground.emptyBody'
  | 'lifecycle.congratsAgent'
  | 'lifecycle.taskCompleted'
  | 'lifecycle.agentIntroduced'
  | 'lifecycle.sessionStarted'
  | 'lifecycle.sessionEnded'
  | 'lifecycle.inspectJson'
  | 'lifecycle.hideJson'
  | 'lifecycle.summary'
  | 'lifecycle.artifacts'
  | 'lifecycle.duration'
  | 'lifecycle.toolsUsed'
  | 'trackpad.title'
  | 'trackpad.show'
  | 'trackpad.hide'
  | 'trackpad.hint'
  | 'trackpad.leftClick'
  | 'trackpad.rightClick'
  | 'trackpad.doubleClick'
  | 'trackpad.scroll'
  | 'trackpad.drag'
  | 'trackpad.dragging'
  | 'studio.explorer'
  | 'studio.terminal'
  | 'studio.openInVmIde'
  | 'studio.newWorkspace'
  | 'studio.refresh'
  | 'common.initializing'
  | 'common.oauth'
  | 'common.refresh'
  | 'common.close'
  | 'common.save'
  | 'common.cancel';

const DICTIONARY: Record<CortexLang, Record<TranslationKey, string>> = {
  en: {
    'nav.group.workspace': 'Workspace',
    'nav.group.engineering': 'Engineering',
    'nav.group.system': 'System',
    'nav.overview': 'Overview',
    'nav.playground': 'AI Playground',
    'nav.studio': 'Cortex Studio',
    'nav.hub': 'Projects & MCP Hub',
    'nav.terminal': 'Sandbox Studio',
    'nav.vm': 'VM Studio',
    'nav.files': 'Source Control',
    'nav.browser': 'Browser Lab',
    'nav.agents': 'Agent Studio',
    'nav.intelligence': 'Project Intelligence',
    'nav.security': 'Security Center',
    'nav.observability': 'Observability',
    'nav.library': 'Brain & Library',
    'nav.explore': 'Tool Registry',
    'nav.oauth': 'MCP & OAuth',
    'nav.history': 'Audit Logs',
    'nav.newWorkspace': 'AI Playground',
    'nav.filterPlaceholder': 'Filter navigation',
    'nav.language': 'Language',
    'dock.home': 'Home',
    'dock.ai': 'AI',
    'dock.ide': 'Studio',
    'dock.vm': 'VM',
    'dock.mcp': 'MCP',
    'dock.menu': 'Menu',
    'playground.title': 'Cortex AI Playground',
    'playground.subtitle':
      'Bring your own API key across OpenAI, Gemini, Anthropic, Groq, Hugging Face, Cloudflare Workers AI, or any OpenAI-compatible endpoint with full MCP, VM, and Studio tool parity.',
    'playground.provider': 'Provider',
    'playground.model': 'Model',
    'playground.apiKey': 'API Key (BYOK)',
    'playground.validate': 'Validate',
    'playground.validating': 'Validating...',
    'playground.validated': 'Key verified',
    'playground.clearKey': 'Clear key',
    'playground.baseUrl': 'Endpoint Base URL',
    'playground.customHeader': 'Auth Header (optional)',
    'playground.promptPlaceholder':
      'Ask Cortex AI to run tools, VM, or IDE...',
    'playground.send': 'Run Agent',
    'playground.stop': 'Stop',
    'playground.toolsParity': 'Tool Parity',
    'playground.liveLogs': 'Execution Logs',
    'playground.artifacts': 'Artifacts',
    'playground.preview': 'Instant Preview',
    'playground.emptyTitle': 'Full MCP parity, your own model key',
    'playground.emptyBody':
      'Enter a provider key above to validate it live, choose which tool groups to expose, and run real VM, Studio IDE, Sandbox, and deployment tasks.',
    'lifecycle.congratsAgent': 'Congrats Agent!',
    'lifecycle.taskCompleted': 'Task Completed',
    'lifecycle.agentIntroduced': 'Agent Online',
    'lifecycle.sessionStarted': 'Session Started',
    'lifecycle.sessionEnded': 'Session Summary',
    'lifecycle.inspectJson': 'Inspect raw JSON',
    'lifecycle.hideJson': 'Hide raw JSON',
    'lifecycle.summary': 'Summary',
    'lifecycle.artifacts': 'Artifacts',
    'lifecycle.duration': 'Duration',
    'lifecycle.toolsUsed': 'Tools Used',
    'trackpad.title': 'Virtual Trackpad',
    'trackpad.show': 'Trackpad',
    'trackpad.hide': 'Hide Pad',
    'trackpad.hint': 'Drag to move · Tap to click · 2x tap & hold to drag · 2-finger scroll',
    'trackpad.leftClick': 'Left',
    'trackpad.rightClick': 'Right',
    'trackpad.doubleClick': 'Double',
    'trackpad.scroll': 'Scroll',
    'trackpad.drag': 'Click & Move',
    'trackpad.dragging': 'Holding Left Click',
    'studio.explorer': 'Explorer',
    'studio.terminal': 'Terminal',
    'studio.openInVmIde': 'Open in VM IDE',
    'studio.newWorkspace': 'New Workspace',
    'studio.refresh': 'Refresh',
    'common.initializing': 'Preparing workspace...',
    'common.oauth': 'OAuth',
    'common.refresh': 'Refresh',
    'common.close': 'Close',
    'common.save': 'Save',
    'common.cancel': 'Cancel',
  },
  bn: {
    'nav.group.workspace': 'ওয়ার্কস্পেস',
    'nav.group.engineering': 'ইঞ্জিনিয়ারিং',
    'nav.group.system': 'সিস্টেম',
    'nav.overview': 'ওভারভিউ',
    'nav.playground': 'এআই প্লেগ্রাউন্ড',
    'nav.studio': 'কর্টেক্স স্টুডিও',
    'nav.hub': 'প্রজেক্ট ও এমসিপি হাব',
    'nav.terminal': 'স্যান্ডবক্স স্টুডিও',
    'nav.vm': 'ভিএম স্টুডিও',
    'nav.files': 'সোর্স কন্ট্রোল',
    'nav.browser': 'ব্রাউজার ল্যাব',
    'nav.agents': 'এজেন্ট স্টুডিও',
    'nav.intelligence': 'প্রজেক্ট ইন্টেলিজেন্স',
    'nav.security': 'সিকিউরিটি সেন্টার',
    'nav.observability': 'অবজারভেবিলিটি',
    'nav.library': 'ব্রেন ও লাইব্রেরি',
    'nav.explore': 'টুল রেজিস্ট্রি',
    'nav.oauth': 'এমসিপি ও OAuth',
    'nav.history': 'অডিট লগ',
    'nav.newWorkspace': 'এআই প্লেগ্রাউন্ড',
    'nav.filterPlaceholder': 'মেনু খুঁজুন',
    'nav.language': 'ভাষা',
    'dock.home': 'হোম',
    'dock.ai': 'এআই',
    'dock.ide': 'স্টুডিও',
    'dock.vm': 'ভিএম',
    'dock.mcp': 'এমসিপি',
    'dock.menu': 'মেনু',
    'playground.title': 'কর্টেক্স এআই প্লেগ্রাউন্ড',
    'playground.subtitle':
      'OpenAI, Gemini, Anthropic, Groq, Hugging Face, Cloudflare Workers AI অথবা যেকোনো কাস্টম এন্ডপয়েন্টে আপনার নিজস্ব কী ব্যবহার করুন — পূর্ণ MCP, VM এবং Studio টুল সুবিধাসহ।',
    'playground.provider': 'প্রোভাইডার',
    'playground.model': 'মডেল',
    'playground.apiKey': 'এপিআই কী (BYOK)',
    'playground.validate': 'যাচাই করুন',
    'playground.validating': 'যাচাই হচ্ছে...',
    'playground.validated': 'কী যাচাইকৃত',
    'playground.clearKey': 'মুছুন',
    'playground.baseUrl': 'এন্ডপয়েন্ট বেস URL',
    'playground.customHeader': 'অথ হেডার (ঐচ্ছিক)',
    'playground.promptPlaceholder':
      'VM, IDE বা MCP টুল চালাতে নির্দেশ লিখুন...',
    'playground.send': 'রান করুন',
    'playground.stop': 'থামান',
    'playground.toolsParity': 'টুল অ্যাক্সেস',
    'playground.liveLogs': 'লাইভ লগ',
    'playground.artifacts': 'আর্টিফ্যাক্ট',
    'playground.preview': 'তাৎক্ষণিক প্রিভিউ',
    'playground.emptyTitle': 'পূর্ণ MCP শক্তি, আপনার নিজস্ব এপিআই কী',
    'playground.emptyBody':
      'উপরে একটি প্রোভাইডার কী দিয়ে যাচাই করুন, প্রয়োজনীয় টুল গ্রুপ নির্বাচন করুন এবং সরাসরি VM, স্টুডিও ও ডেপ্লয়মেন্ট কাজ চালান।',
    'lifecycle.congratsAgent': 'অভিনন্দন এজেন্ট!',
    'lifecycle.taskCompleted': 'কাজ সম্পন্ন হয়েছে',
    'lifecycle.agentIntroduced': 'এজেন্ট প্রস্তুত',
    'lifecycle.sessionStarted': 'সেশন শুরু হয়েছে',
    'lifecycle.sessionEnded': 'সেশন সারসংক্ষেপ',
    'lifecycle.inspectJson': 'র JSON দেখুন',
    'lifecycle.hideJson': 'JSON লুকান',
    'lifecycle.summary': 'সারসংক্ষেপ',
    'lifecycle.artifacts': 'আর্টিফ্যাক্টসমূহ',
    'lifecycle.duration': 'সময়কাল',
    'lifecycle.toolsUsed': 'ব্যবহৃত টুল',
    'trackpad.title': 'ভার্চুয়াল ট্র্যাকপ্যাড',
    'trackpad.show': 'ট্র্যাকপ্যাড',
    'trackpad.hide': 'লুকান',
    'trackpad.hint': 'সরাতে ড্র্যাগ · ক্লিক করতে ট্যাপ · ডাবল-ট্যাপ ও ধরে ড্র্যাগ · ২ আঙুলে স্ক্রল',
    'trackpad.leftClick': 'লেফট',
    'trackpad.rightClick': 'রাইট',
    'trackpad.doubleClick': 'ডাবল',
    'trackpad.scroll': 'স্ক্রল',
    'trackpad.drag': 'ক্লিক ও মুভ',
    'trackpad.dragging': 'লেফট ক্লিক ধরে আছে',
    'studio.explorer': 'এক্সপ্লোরার',
    'studio.terminal': 'টার্মিনাল',
    'studio.openInVmIde': 'ভিএম IDE-তে খুলুন',
    'studio.newWorkspace': 'নতুন ওয়ার্কস্পেস',
    'studio.refresh': 'রিফ্রেশ',
    'common.initializing': 'ওয়ার্কস্পেস প্রস্তুত হচ্ছে...',
    'common.oauth': 'OAuth',
    'common.refresh': 'রিফ্রেশ',
    'common.close': 'বন্ধ',
    'common.save': 'সংরক্ষণ',
    'common.cancel': 'বাতিল',
  },
  es: {
    'nav.group.workspace': 'Espacio de trabajo',
    'nav.group.engineering': 'Ingeniería',
    'nav.group.system': 'Sistema',
    'nav.overview': 'Resumen',
    'nav.playground': 'AI Playground',
    'nav.studio': 'Cortex Studio',
    'nav.hub': 'Proyectos y MCP',
    'nav.terminal': 'Sandbox Studio',
    'nav.vm': 'VM Studio',
    'nav.files': 'Control de código',
    'nav.browser': 'Browser Lab',
    'nav.agents': 'Agent Studio',
    'nav.intelligence': 'Inteligencia',
    'nav.security': 'Seguridad',
    'nav.observability': 'Observabilidad',
    'nav.library': 'Memoria y Librería',
    'nav.explore': 'Registro de tools',
    'nav.oauth': 'MCP y OAuth',
    'nav.history': 'Auditoría',
    'nav.newWorkspace': 'AI Playground',
    'nav.filterPlaceholder': 'Filtrar navegación',
    'nav.language': 'Idioma',
    'dock.home': 'Inicio',
    'dock.ai': 'IA',
    'dock.ide': 'Studio',
    'dock.vm': 'VM',
    'dock.mcp': 'MCP',
    'dock.menu': 'Menú',
    'playground.title': 'Cortex AI Playground',
    'playground.subtitle':
      'Usa tu propia clave API con OpenAI, Gemini, Anthropic, Groq, Hugging Face, Cloudflare Workers AI o cualquier endpoint compatible con paridad total de MCP, VM y Studio.',
    'playground.provider': 'Proveedor',
    'playground.model': 'Modelo',
    'playground.apiKey': 'Clave API (BYOK)',
    'playground.validate': 'Validar',
    'playground.validating': 'Validando...',
    'playground.validated': 'Clave verificada',
    'playground.clearKey': 'Limpiar',
    'playground.baseUrl': 'URL base del endpoint',
    'playground.customHeader': 'Cabecera Auth (opcional)',
    'playground.promptPlaceholder':
      'Pide ejecutar herramientas, VM o IDE...',
    'playground.send': 'Ejecutar',
    'playground.stop': 'Detener',
    'playground.toolsParity': 'Paridad de tools',
    'playground.liveLogs': 'Registros en vivo',
    'playground.artifacts': 'Artefactos',
    'playground.preview': 'Vista previa',
    'playground.emptyTitle': 'Paridad total con MCP usando tu clave',
    'playground.emptyBody':
      'Introduce y valida tu clave arriba, activa los grupos de herramientas y ejecuta tareas reales en VM, Studio IDE, Sandbox y despliegues.',
    'lifecycle.congratsAgent': '¡Felicidades Agente!',
    'lifecycle.taskCompleted': 'Tarea Completada',
    'lifecycle.agentIntroduced': 'Agente en Línea',
    'lifecycle.sessionStarted': 'Sesión Iniciada',
    'lifecycle.sessionEnded': 'Resumen de Sesión',
    'lifecycle.inspectJson': 'Inspeccionar JSON',
    'lifecycle.hideJson': 'Ocultar JSON',
    'lifecycle.summary': 'Resumen',
    'lifecycle.artifacts': 'Artefactos',
    'lifecycle.duration': 'Duración',
    'lifecycle.toolsUsed': 'Tools usadas',
    'trackpad.title': 'Trackpad Virtual',
    'trackpad.show': 'Trackpad',
    'trackpad.hide': 'Ocultar',
    'trackpad.hint': 'Arrastra para mover · Toca clic · 2x toque y mantén para arrastrar · 2 dedos scroll',
    'trackpad.leftClick': 'Izq.',
    'trackpad.rightClick': 'Der.',
    'trackpad.doubleClick': 'Doble',
    'trackpad.scroll': 'Scroll',
    'trackpad.drag': 'Clic y Mover',
    'trackpad.dragging': 'Clic Izq. Sostenido',
    'studio.explorer': 'Explorador',
    'studio.terminal': 'Terminal',
    'studio.openInVmIde': 'Abrir en VM IDE',
    'studio.newWorkspace': 'Nuevo Workspace',
    'studio.refresh': 'Actualizar',
    'common.initializing': 'Preparando espacio...',
    'common.oauth': 'OAuth',
    'common.refresh': 'Actualizar',
    'common.close': 'Cerrar',
    'common.save': 'Guardar',
    'common.cancel': 'Cancelar',
  },
};

interface I18nContextValue {
  lang: CortexLang;
  setLang: (next: CortexLang) => void;
  t: (key: TranslationKey, fallback?: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'en',
  setLang: () => undefined,
  t: (key, fallback) => fallback || DICTIONARY.en[key] || key,
});

const STORAGE_KEY = 'cortex_ui_lang';

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<CortexLang>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'bn' || saved === 'es') return saved;
    } catch {
      // Ignore storage read errors
    }
    return 'en';
  });

  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // Ignore storage write errors
    }
  }, [lang]);

  const setLang = useCallback((next: CortexLang) => {
    setLangState(next);
  }, []);

  const t = useCallback(
    (key: TranslationKey, fallback?: string) => {
      return DICTIONARY[lang]?.[key] ?? DICTIONARY.en[key] ?? fallback ?? key;
    },
    [lang],
  );

  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
