import { redact, redactValue } from './redact';

/**
 * Log levels
 */
export enum LogLevel {
  DEBUG = 0,
  INFO = 1,
  WARN = 2,
  ERROR = 3,
}

/**
 * Anything with console-style methods: `console`, pino, winston, ...
 */
export interface LoggerLike {
  debug(message: string, ...args: unknown[]): void;
  info(message: string, ...args: unknown[]): void;
  warn(message: string, ...args: unknown[]): void;
  error(message: string, ...args: unknown[]): void;
}

/**
 * Simple logger with levels.
 *
 * Every message and argument is passed through `redact()`, so client secrets,
 * refresh/access tokens and authorization codes never reach the console (or `sink`).
 */
export class Logger {
  private level: LogLevel;
  private prefix: string;
  private sink: LoggerLike;

  constructor(level: LogLevel = LogLevel.INFO, prefix: string = '', sink: LoggerLike = console) {
    this.level = level;
    this.prefix = prefix;
    this.sink = sink;
  }

  /**
   * Set log level
   */
  setLevel(level: LogLevel): void {
    this.level = level;
  }

  /**
   * Set prefix for log messages
   */
  setPrefix(prefix: string): void {
    this.prefix = prefix;
  }

  /**
   * Get formatted timestamp
   */
  private getTimestamp(): string {
    return new Date().toISOString();
  }

  /**
   * Format log message with timestamp
   */
  private formatMessage(level: string, message: string): string {
    const timestamp = this.getTimestamp();
    const prefixPart = this.prefix ? ` [${this.prefix}]` : '';
    return `[${timestamp}] [${level}]${prefixPart} ${redact(message)}`;
  }

  /**
   * Debug log
   */
  debug(message: string, ...args: unknown[]): void {
    if (this.level <= LogLevel.DEBUG) {
      this.sink.debug(this.formatMessage('DEBUG', message), ...args.map(redactValue));
    }
  }

  /**
   * Info log
   */
  info(message: string, ...args: unknown[]): void {
    if (this.level <= LogLevel.INFO) {
      this.sink.info(this.formatMessage('INFO', message), ...args.map(redactValue));
    }
  }

  /**
   * Warn log
   */
  warn(message: string, ...args: unknown[]): void {
    if (this.level <= LogLevel.WARN) {
      this.sink.warn(this.formatMessage('WARN', message), ...args.map(redactValue));
    }
  }

  /**
   * Error log
   */
  error(message: string, ...args: unknown[]): void {
    if (this.level <= LogLevel.ERROR) {
      this.sink.error(this.formatMessage('ERROR', message), ...args.map(redactValue));
    }
  }
}

export const defaultLogger = new Logger();
