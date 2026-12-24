import XCTest

/// Exports a note in the real iOS app, through the real save dialog.
/// `run.sh` looks at the files after this.
final class ExportTests: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "com.adhamhaithameid.onemark")

  override func setUp() {
    continueAfterFailure = false
    app.activate() // `run.sh` started it
  }

  func testSavesAndCancels() {
    tap(startingWith: "Welcome", seconds: 90)

    export("Web page (HTML)")
    tapInDialog(["Save", "Move", "Copy"])
    see("Exported Welcome.html")

    export("Word (DOCX)")
    tapInDialog(["Save", "Move", "Copy"])
    see("Exported Welcome.docx")

    export("Book (EPUB)")
    cancelDialog()
    tap("More actions")
    see("Export…")
  }

  private func export(_ kind: String) {
    tap("More actions")
    tap("Export…")
    tap(kind)
  }

  private func element(_ format: String, _ text: String) -> XCUIElement {
    app.webViews.descendants(matching: .any).matching(NSPredicate(format: format, text)).firstMatch
  }

  private func tap(_ label: String) {
    let found = element("label == %@", label)
    XCTAssertTrue(found.waitForExistence(timeout: 30), "no \(label) in:\n\(app.debugDescription)")
    found.tap()
  }

  private func tap(startingWith text: String, seconds: TimeInterval) {
    let found = element("label BEGINSWITH %@", text)
    XCTAssertTrue(found.waitForExistence(timeout: seconds), "no \(text) in:\n\(app.debugDescription)")
    found.tap()
  }

  private func see(_ text: String) {
    let found = element("label CONTAINS %@", text)
    XCTAssertTrue(found.waitForExistence(timeout: 30), "no \(text) in:\n\(app.debugDescription)")
  }

  /// Inside a folder, a narrow phone shows Back and not Cancel.
  private func cancelDialog() {
    let names = ["Cancel", "Close"]
    let cancel = app.buttons.matching(NSPredicate(format: "label IN %@", names)).firstMatch
    let back = app.buttons["BackButton"]
    XCTAssertTrue(app.buttons["Save"].waitForExistence(timeout: 60), "no dialog in:\n\(app.debugDescription)")
    for _ in 0..<3 where !cancel.waitForExistence(timeout: 5) && back.exists { back.tap() }
    tapInDialog(names)
  }

  /// The name of the button is not the same in each version of iOS.
  private func tapInDialog(_ names: [String]) {
    let button = app.buttons.matching(NSPredicate(format: "label IN %@", names)).firstMatch
    XCTAssertTrue(button.waitForExistence(timeout: 60), "no \(names) in:\n\(app.debugDescription)")
    let ready = expectation(for: NSPredicate(format: "isHittable == true AND isEnabled == true"), evaluatedWith: button)
    wait(for: [ready], timeout: 30)
    button.tap()
  }
}
