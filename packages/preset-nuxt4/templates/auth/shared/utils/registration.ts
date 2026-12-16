export interface RegistrationConfig {
    allowRegistration?: unknown
    allowUnverifiedRegistration?: unknown
    authVerification?: unknown
    requireEmailVerification?: unknown
}

/** Whether self-service signup is open. Without enforced e-mail verification it needs an explicit opt-out. */
export function isRegistrationOpen(config: RegistrationConfig): boolean {
    if (config.allowRegistration !== true) return false
    if (config.allowUnverifiedRegistration === true) return true
    return config.authVerification === true && config.requireEmailVerification === true
}

/** True when the registration flag is on but signup stays closed, so the server can say why. */
export function isRegistrationBlockedByVerification(config: RegistrationConfig): boolean {
    return config.allowRegistration === true && !isRegistrationOpen(config)
}
