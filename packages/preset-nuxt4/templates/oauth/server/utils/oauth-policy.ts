// No `#server` imports or Nitro auto-imports: the unit tests load this file directly.

export type OAuthAccountDecision = 'existing' | 'link' | 'create' | 'email_in_use' | 'email_unverified'

export function oauthAccountDecision(facts: {
    /** The provider identity is already linked to an account. */
    linked: boolean
    /** A local account has the same email. */
    emailTaken: boolean
    /** The provider confirms the address belongs to this person. */
    emailVerified: boolean
    /** A stand-in address the provider guarantees is unique to this identity, such as GitHub's noreply address. */
    syntheticEmail: boolean
    linkByEmail: boolean
}): OAuthAccountDecision {
    if (facts.linked) return 'existing'
    if (facts.emailTaken) return facts.linkByEmail && facts.emailVerified && !facts.syntheticEmail ? 'link' : 'email_in_use'
    // An unverified address must not claim an account its real owner would later be locked out of, or linked into.
    return facts.emailVerified || facts.syntheticEmail ? 'create' : 'email_unverified'
}

export type OAuthRefusal = 'email_in_use' | 'email_unverified' | 'sso_required'

/** Where to send the browser after a refused sign-in. */
export function oauthRefusalPath(refusal: OAuthRefusal): string {
    return refusal === 'sso_required' ? '/login?sso_error=SSO_REQUIRED' : `/login?oauth_error=${refusal}`
}

export function normalizeEmail(email: string): string {
    return email.trim().toLowerCase()
}
