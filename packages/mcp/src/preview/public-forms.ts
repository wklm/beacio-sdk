import { Token, Tokenizer, TokenizerMode } from 'parse5';

// Only explicit field semantics count. Preserve pairing codes, one-time codes,
// wallet addresses and ordinary help text about passwords or payments.
const controls = /<(?:input|select|textarea)(?=[\t\n\f\r />])/i;
const autocomplete = /(?:^|[\t\n\f\r ])(?:current-password|new-password|cc-(?:name|given-name|additional-name|family-name|number|exp|exp-month|exp-year|csc|type))(?=$|[\t\n\f\r ])/i;
const password = /^(?:current|new|old|user|account|login|confirm|repeat|retype)?(?:password|passwd)$/i;
const card = /^(?:(?:creditcard|debitcard|card|cc)(?:num(?:ber)?|no|exp|expiry|expmonth|expyear|securitycode|cvc2?|cvv2?|csc)|cvc2?|cvv2?)$/i;
const attributes = new Set(['type', 'autocomplete', 'name', 'id', 'placeholder', 'aria-label']);
const rawText = new Set(['style', 'xmp', 'iframe', 'noembed', 'noframes']);
const ignore = () => undefined;

// Keep at most six attributes per tag, even on a large generated page.
// parse5 still decodes character references and keeps the first occurrence.
class FieldTokenizer extends Tokenizer {
  protected override _leaveAttrName() {
    if (attributes.has(this.currentAttr.name)) {super._leaveAttrName();}
  }
}

function collectionField(tag: Token.TagToken): boolean {
  if (tag.tagName === 'input') {
    const type = Token.getTokenAttr(tag, 'type') ?? '';
    if (/^password$/i.test(type)) {return true;}
    if (/^(?:button|submit|reset|image|hidden|checkbox|radio)$/i.test(type)) {return false;}
  } else if (tag.tagName !== 'select' && tag.tagName !== 'textarea') {
    return false;
  }
  return tag.attrs.some(({ name, value }) => {
    if (name === 'autocomplete') {return autocomplete.test(value);}
    if (name === 'type' || value.length > 128) {return false;}
    const label = value.replaceAll(/[\s._[\]-]/g, '').replace(/^enter(?:your)?/i, '');
    return password.test(label) || card.test(label);
  });
}

/** Scan the already bounded UTF-8 HTML without constructing a DOM or executing scripts. */
export function hasPublicFormRestriction(html: string): boolean {
  if (!controls.test(html)) {return false;}
  let restricted = false;
  const tokenizer = new FieldTokenizer({}, {
    onStartTag(tag) {
      if (collectionField(tag)) {
        restricted = true;
        tokenizer.pause();
      } else if (tag.selfClosing) {
        // A self-closing SVG title or style ends here. Continue with the page.
        return;
      } else if (tag.tagName === 'script') {
        tokenizer.state = TokenizerMode.SCRIPT_DATA;
      } else if (tag.tagName === 'textarea' || tag.tagName === 'title') {
        tokenizer.state = TokenizerMode.RCDATA;
      } else if (rawText.has(tag.tagName)) {
        tokenizer.state = TokenizerMode.RAWTEXT;
      } else if (tag.tagName === 'plaintext') {
        tokenizer.state = TokenizerMode.PLAINTEXT;
      }
    },
    onComment: ignore, onDoctype: ignore, onEndTag: ignore, onEof: ignore,
    onCharacter: ignore, onNullCharacter: ignore, onWhitespaceCharacter: ignore,
  });
  tokenizer.write(html, true);
  return restricted;
}
