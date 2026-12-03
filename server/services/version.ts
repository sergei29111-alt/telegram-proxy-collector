// Версия доски «<id запуска>-<счётчик>» в памяти. Растёт при любом изменении задач,
// направлений, участников и настроек; клиенты опрашивают её раз в 5 секунд.

export class BoardVersion {
  private counter = 0;
  constructor(private readonly runId = String(Math.floor(Date.now() / 1000))) {}

  get(): string {
    return `${this.runId}-${this.counter}`;
  }

  bump(): string {
    this.counter++;
    return this.get();
  }
}
