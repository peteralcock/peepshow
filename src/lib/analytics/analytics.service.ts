// Compatibility surface for local UI consumers. Analytics is disabled in Peepshow.

import type { answerFailureCause } from '../funnel/answerFailure.mjs';

// --- Types ---

export type ModelProviderType = 'cloud' | 'local';

export type AssistantMode = 'launcher' | 'overlay' | 'undetectable' | string;

export type AnalyticsEventName =
    // App Lifecycle
    | 'app_opened'
    | 'app_closed'
    | 'first_launch'
    // Feature Usage
    | 'assistant_started'
    | 'assistant_stopped'
    | 'mode_selected'
    | 'copy_answer_clicked'
    | 'calendar_connected'
    | 'pdf_exported'
    // Meeting Lifecycle
    | 'meeting_started'
    | 'meeting_ended'
    // Model Usage
    | 'model_used'
    // Session
    | 'session_duration'
    // Engagement
    | 'command_executed'
    | 'conversation_started';

interface ModelUsedPayload {
    model_name: string;
    provider_type: ModelProviderType;
    latency_ms: number;
    tokens_used?: number;
}

// Peepshow does not load or send analytics.

// --- Provider Detection ---

/** Detect if a model is running locally (Ollama) or in the cloud */
export function detectProviderType(modelName: string): ModelProviderType {
    const lower = modelName.toLowerCase();
    // Ollama / local model patterns
    if (
        lower.startsWith('ollama:') ||
        lower.includes('llama') ||
        lower.includes('mistral') ||
        lower.includes('codellama') ||
        lower.includes('phi') ||
        lower.includes('deepseek') ||
        lower.includes('qwen') ||
        lower.includes('vicuna') ||
        lower.includes('orca')
    ) {
        return 'local';
    }
    // Cloud models (Gemini, GPT, Claude, Groq)
    return 'cloud';
}

/**
 * What is told of a model. A name the user may have given it (their own gateway,
 * Ollama) or an endpoint's id is not: "Never what you say, see or type" is what
 * the switch in Settings promises.
 */
export function reportableModel(name: string): string {
    const own = /^(ollama|litellm|ninerouter)\b/i.exec(name);
    if (own) return own[1].toLowerCase();
    return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(name) ? 'custom' : name;
}

// Retain pure command classification for existing UI callers.
type FunnelFeature =
    | 'answer' | 'follow_up' | 'recap' | 'suggest_questions' | 'clarify' | 'brainstorm'
    | 'chat' | 'search' | 'copy_answer' | 'pdf_export' | 'calendar_connect';

/** The funnel's name for a command, or null for commands that are navigation rather than use. */
export function funnelFeatureForCommand(commandType: string): FunnelFeature | null {
    if (commandType === 'what_to_say') return 'answer';
    if (commandType.startsWith('follow_up_')) return 'follow_up';
    if (commandType === 'recap' || commandType === 'suggest_questions' || commandType === 'clarify' || commandType === 'brainstorm') return commandType;
    if (commandType === 'ai_query_search' || commandType === 'literal_search') return 'search';
    return null;
}

/**
 * An answer was asked for and did not come: report the kind of cause, and only
 * that (src/lib/funnel/answerFailure.mjs). A stopped or cut-short answer is not
 * a failure and reports nothing. The main process allows one per cause per day,
 * so calling this twice for one failure (a state updater that runs again)
 * changes nothing.
 */
export function reportAnswerFailed(_failure: Parameters<typeof answerFailureCause>[0], _raw?: unknown): void { /* disabled */ }

// --- Service ---

class AnalyticsService {
    private static instance: AnalyticsService;
    private undetectable = false;
    private constructor() {}
    public static getInstance(): AnalyticsService { return this.instance ??= new AnalyticsService(); }
    public setUndetectable(value: boolean): void { this.undetectable = value; }
    public isUndetectable(): boolean { return this.undetectable; }
    public setStatisticsOff(_off: boolean): void {}
    public async startAnalytics(readUndetectable: (() => Promise<boolean>) | undefined, _readStatistics?: () => Promise<boolean>): Promise<boolean> {
        try { this.undetectable = (await readUndetectable?.()) === true; } catch { this.undetectable = true; }
        return false;
    }
    public initAnalytics(): void {}
    public trackAppOpen(): void {}
    public trackAppClose(): void {}
    public trackAssistantStart(): void {}
    public trackAssistantStop(): void {}
    public trackModeSelected(_mode: AssistantMode): void {}
    public trackModelUsed(_payload: ModelUsedPayload): void {}
    public trackCopyAnswer(): void {}
    public trackChatQuestionSent(): void {}
    public trackCommandExecuted(_commandType: string): void {}
    public trackConversationStarted(): void {}
    public trackCalendarConnected(): void {}
    public trackMeetingStarted(): void {}
    public trackMeetingEnded(): void {}
    public trackPdfExported(): void {}
}

export const analytics = AnalyticsService.getInstance();
