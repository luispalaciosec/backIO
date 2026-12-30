/** Basecamp rechaza la dirección de internet de este servidor (30/12/2026): falla todo, sea quien sea la persona. */
export class BasecampBloqueado extends Error {
  constructor() {
    super(
      'Basecamp está bloqueando la conexión de BackIO, así que esto no se completó. No es tu cuenta ni tu mensaje: avisa a quien administra BackIO.',
    );
  }
}
