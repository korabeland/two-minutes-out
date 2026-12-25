import Testing

/// Intent: the approved plan for signing in. The server gives the app's sign-in only to the app whose secret fits the
/// challenge sent before (PKCE).
struct SignInTests {
  /// The example of RFC 7636, Appendix B.
  @Test("makes the challenge the standard way")
  func challenge() {
    #expect(SignIn.challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
  }
}
