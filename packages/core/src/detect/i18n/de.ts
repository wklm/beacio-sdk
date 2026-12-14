/**
 * German (`de`) built-in pack, moved from i18n.ts (i18n.ts was over
 * the 20,000-byte limit that scripts/ci/check-staged-file-tokens.mjs applies to
 * a staged file). Changed since the move: privacyBody and privacySummary, and
 * the `satisfies BuiltInPack` check. i18n.ts imports it for PACKS. The import
 * below is type-only (`import type`, erased by the compiler), so this module
 * adds no runtime import of i18n.ts.
 */
import type { BuiltInPack, LocaleStrings } from '../i18n';

/**
 * German (`de`) pack. Mirrors EN_STRINGS key-for-key (i18n.test.ts pins the
 * parity, so this pack can never fall behind a new English string). Native,
 * neutral install-path German, worded to be true on iPhone, iPad and Mac (no
 * device names, no "tippe", no Settings path; one wording since 2026-11-12). The
 * stylized brand word "beacio" stays lowercase mid-sentence, matching the
 * English copy and the app's lowercase display name.
 */
export const DE_STRINGS: LocaleStrings = {
  buttonText: 'Einrichtung starten',
  dismiss: 'Jetzt nicht',
  dontShowAgain: 'Nicht mehr anzeigen',
  states: {
    'not-installed': {
      title: 'Bluetooth in Safari einrichten',
      body: 'Folge den Schritten unten, um Bluetooth zu aktivieren und zu {operator} zurückzukehren.',
    },
    'installed-inactive': {
      title: 'beacio in Safari aktivieren',
      body: 'beacio ist installiert, aber die Safari-Erweiterung ist deaktiviert. Aktiviere beacio in den Erweiterungseinstellungen von Safari und kehre dann hierher zurück.',
    },
    denied: {
      title: 'beacio für diese Seite erlauben',
      body: 'beacio ist aktiviert, aber für diese Seite noch nicht erlaubt. Erlaube es in den Erweiterungseinstellungen von Safari auf allen Websites.',
    },
    'private-browsing': {
      title: 'Privates Surfen blockiert Erweiterungen',
      body: 'Im privaten Surfmodus sind Safari-Erweiterungen deaktiviert, daher kann beacio hier nicht laufen — auch wenn es installiert ist. Öffne diese Seite in einem normalen Tab, um dein Gerät zu verbinden.',
    },
    'home-screen-web-app': {
      title: 'Diese Seite in Safari öffnen',
      body: 'Diese Seite läuft als Home-Bildschirm-Web-App, in der Safari-Erweiterungen nicht verfügbar sind — beacio kann hier also nicht laufen, auch wenn es installiert ist. Öffne sie in Safari oder füge sie mit deaktiviertem „Als Web-App öffnen“ erneut zum Home-Bildschirm hinzu.',
    },
  },
  steps: [
    { label: 'beacio installieren', why: 'Eine kostenlose, einmalige Begleit-App aus dem App Store.' },
    { label: 'App einmal öffnen', why: 'Damit wird die beacio-Erweiterung zu Safari hinzugefügt.' },
    {
      label: 'In den Safari-Einstellungen aktivieren',
      why: 'Aktiviere beacio in den Erweiterungseinstellungen von Safari.',
    },
    {
      label: 'Website-Zugriff erlauben',
      why: 'Erlaube beacio in den Erweiterungseinstellungen von Safari auf allen Websites.',
    },
    {
      label: 'Bluetooth beim ersten Scan erlauben',
      why: 'Falls du gefragt wirst, ob beacio Bluetooth verwenden darf, wähle „Erlauben“ — du wirst nur einmal gefragt.',
    },
    { label: 'Zurückkehren und neu laden', why: 'Komm zu dieser Seite zurück, lade sie neu und wähle „Verbinden“.' },
  ],
  returnCta: 'Zurück zu {operator}',
  clipboardHint: 'Link wurde außerdem kopiert — füge ihn in Safari ein, falls dieser Link {operator} nicht erneut öffnet.',
  openInSafari: 'In Safari öffnen',
  openInSafariFallback: 'Falls nichts passiert, kopiere diese Adresse in Safari:',
  reload: 'Seite neu laden und erneut prüfen',
  howSummary: 'Wie funktioniert die Einrichtung?',
  howBody: 'beacio nutzt eine einmalige Begleit-App, um die Safari-Erweiterung zu aktivieren. Sobald beacio in den Erweiterungseinstellungen von Safari aktiviert und auf allen Websites erlaubt ist, funktioniert Bluetooth in Safari.',
  howLink: 'Zur vollständigen Einrichtungsanleitung',
  privacySummary: 'Datenschutz: Bluetooth-Daten bleiben auf deinem Gerät',
  privacyBody: 'beacio verarbeitet alle Bluetooth-Daten lokal auf deinem Gerät. Details: beacio.com/privacy',
  stillStuck: 'Kommst du nicht weiter? Einrichtungsanleitung öffnen',
  barTitle: 'Bluetooth aktivieren',
  barText: 'Installiere beacio, öffne die App, aktiviere die Safari-Erweiterung und kehre dann hierher zurück.',
  readyToast: 'beacio ist bereit — wähle „Verbinden“, um dein Gerät mit {operator} zu koppeln.',
  error: {
    dismiss: 'Schließen',
    retry: 'Erneut versuchen',
    titles: {
      INVALID_PARAMETER: 'Etwas ist schiefgelaufen',
      BLUETOOTH_UNAVAILABLE: 'Bluetooth ist nicht verfügbar',
      EXTENSION_NOT_INSTALLED: 'Bluetooth-Einrichtung abschließen',
      EXTENSION_NOT_ENABLED: 'beacio für diese Seite erlauben',
      PERMISSION_DENIED: 'Bluetooth erlauben, um fortzufahren',
      CONSENT_REQUIRED: 'Aktion bestätigen',
      DEVICE_NOT_FOUND: 'Kein Gerät gefunden',
      DEVICE_DISCONNECTED: 'Gerät getrennt',
      CONNECTION_TIMEOUT: 'Zeitüberschreitung der Verbindung',
      SERVICE_NOT_FOUND: 'Gerätefunktion nicht verfügbar',
      CHARACTERISTIC_NOT_FOUND: 'Gerätefunktion nicht verfügbar',
      CHARACTERISTIC_NOT_READABLE: 'Lesen vom Gerät nicht möglich',
      CHARACTERISTIC_NOT_WRITABLE: 'Senden an das Gerät nicht möglich',
      CHARACTERISTIC_NOT_NOTIFIABLE: 'Live-Aktualisierungen nicht verfügbar',
      GATT_OPERATION_FAILED: 'Verbindung unterbrochen',
      SCAN_ALREADY_IN_PROGRESS: 'Suche läuft bereits',
      CONNECTION_LIMIT_REACHED: 'Zu viele Geräte verbunden',
      USER_CANCELLED: 'Verbindung abgebrochen',
      TIMEOUT: 'Zeitüberschreitung des Vorgangs',
      WRITE_INCOMPLETE: 'Senden unvollständig',
    },
    messages: {
      INVALID_PARAMETER: 'Die Anfrage konnte nicht abgeschlossen werden. Lade die Seite neu und versuche es erneut.',
      BLUETOOTH_UNAVAILABLE: 'Schalte Bluetooth ein und versuche es erneut.',
      EXTENSION_NOT_INSTALLED: 'Bluetooth ist für diese Seite noch nicht aktiviert. Schließe die Einrichtung ab und versuche dann erneut, dich zu verbinden.',
      EXTENSION_NOT_ENABLED: 'beacio ist für diese Seite noch nicht erlaubt. Erlaube es in den Erweiterungseinstellungen von Safari auf allen Websites.',
      PERMISSION_DENIED: 'Der Bluetooth-Zugriff wurde nicht gewährt. Wähle selbst „Verbinden“ (Bluetooth startet nur durch deine eigene Aktion auf der Seite) und erlaube den Zugriff, wenn du gefragt wirst.',
      CONSENT_REQUIRED: 'Prüfe das verbundene Gerät und bestätige die gewünschte Aktion vor dem Senden.',
      DEVICE_NOT_FOUND: 'Es wurde kein passendes Gerät gefunden. Schalte dein Gerät ein, halte es in der Nähe und versuche es erneut.',
      DEVICE_DISCONNECTED: 'Die Verbindung zu deinem Gerät wurde unterbrochen. Verbinde dich erneut, um fortzufahren.',
      CONNECTION_TIMEOUT: 'Dein Gerät hat nicht rechtzeitig geantwortet. Halte es in der Nähe und eingeschaltet und versuche es erneut.',
      SERVICE_NOT_FOUND: 'Eine erforderliche Funktion wurde auf diesem Gerät nicht gefunden. Prüfe, ob es das richtige Gerät ist, und versuche es erneut.',
      CHARACTERISTIC_NOT_FOUND: 'Eine erforderliche Funktion wurde auf diesem Gerät nicht gefunden. Prüfe, ob es das richtige Gerät ist, und versuche es erneut.',
      CHARACTERISTIC_NOT_READABLE: 'Dieser Wert kann nicht von deinem Gerät gelesen werden. Für dieses Element ist keine Aktion erforderlich.',
      CHARACTERISTIC_NOT_WRITABLE: 'Dieser Wert kann nicht an dein Gerät gesendet werden. Für dieses Element ist keine Aktion erforderlich.',
      CHARACTERISTIC_NOT_NOTIFIABLE: 'Dieser Wert unterstützt auf deinem Gerät keine Live-Aktualisierungen.',
      GATT_OPERATION_FAILED: 'Etwas hat die Verbindung unterbrochen. Schalte dein Gerät aus und wieder ein und versuche es erneut.',
      SCAN_ALREADY_IN_PROGRESS: 'Es läuft bereits eine Gerätesuche. Warte einen Moment und versuche es erneut.',
      CONNECTION_LIMIT_REACHED: 'Trenne ein anderes Gerät, bevor du ein neues verbindest.',
      USER_CANCELLED: 'Es wurde kein Gerät ausgewählt. Wähle „Verbinden“, um es erneut zu versuchen, wann immer du bereit bist.',
      TIMEOUT: 'Das hat zu lange gedauert. Prüfe, ob dein Gerät in der Nähe und eingeschaltet ist, und versuche es erneut.',
      WRITE_INCOMPLETE: 'Dein Gerät hat möglicherweise einen Teil der Daten erhalten. Prüfe seinen Zustand, bevor du weitere Daten sendest.',
    },
    reloadRequired: {
      title: 'Seite neu laden',
      body: 'Lade diese Seite neu und versuche es erneut.',
    },
    generic: {
      title: 'Etwas ist schiefgelaufen',
      body: 'Etwas hat die Verbindung unterbrochen. Bitte versuche es erneut.',
    },
  },
} satisfies BuiltInPack;
