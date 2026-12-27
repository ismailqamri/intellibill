class WhatsAppError extends Error {
    constructor(code, message, uncertain = false) { super(message); this.code = String(code); this.uncertain = uncertain; }
}
module.exports = { WhatsAppError };
