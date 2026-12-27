#if os(macOS)
import AppKit
import ApplicationServices
import XCTest

/// Hey Appu's helper commands against the bench's fixture window (apps/desktop/bench/computer/targets/mac_target.swift,
/// role `heyappu`), on a Mac. HELPER_BIN is the built helper and FIXTURE_BIN the built fixture; without them, or
/// without Accessibility and Screen Recording for this process, the tests are skipped and say why.
final class LiveTests: XCTestCase {
    static let place = (x: 80.0, y: 120.0, w: 620.0, h: 460.0)

    var helper: Lines!
    var fixture: Lines!
    var extra: [Lines] = []
    var nextId = 0

    override func setUpWithError() throws {
        let env = ProcessInfo.processInfo.environment
        guard let helperBin = env["HELPER_BIN"], let fixtureBin = env["FIXTURE_BIN"] else {
            throw XCTSkip("HELPER_BIN and FIXTURE_BIN name the built helper and fixture")
        }
        guard AXIsProcessTrusted() else { throw XCTSkip("this process has no Accessibility permission") }
        guard CGPreflightScreenCaptureAccess() else { throw XCTSkip("this process has no Screen Recording permission") }
        fixture = try Lines(fixtureBin, ["heyappu", "\(Self.place.x)", "\(Self.place.y)", "\(Self.place.w)", "\(Self.place.h)"])
        XCTAssertNotNil(fixture.wait(5) { $0["ev"] as? String == "ready" }, "the fixture started")
        fixture.write("front")
        Thread.sleep(forTimeInterval: 0.6)
        helper = try Lines(helperBin, ["--stdio"])
    }

    override func tearDown() {
        if let helper {
            _ = try? request("ha_stream_stop")
            _ = try? request("ha_tap_stop")
            helper.stop()
        }
        fixture?.stop()
        extra.forEach { $0.stop() }
        super.tearDown()
    }

    // MARK: - harness

    @discardableResult
    func request(_ cmd: String, _ params: [String: Any] = [:], timeout: Double = 10) throws -> [String: Any] {
        nextId += 1
        let id = nextId
        helper.send(["id": id, "cmd": cmd, "params": params])
        guard let reply = helper.wait(timeout, { ($0["id"] as? Int) == id }) else { throw Failure("\(cmd): no answer") }
        guard reply["ok"] as? Bool == true else { throw Failure("\(cmd): \(reply["error"] ?? "failed")") }
        return reply["result"] as? [String: Any] ?? [:]
    }

    struct Failure: Error, CustomStringConvertible {
        let description: String
        init(_ d: String) { description = d }
    }

    func event(_ kind: String, _ timeout: Double, after: Int = 0, _ match: @escaping ([String: Any]) -> Bool = { _ in true }) -> [String: Any]? {
        helper.wait(timeout, from: after) { $0["event"] as? String == "heyappu" && $0["kind"] as? String == kind && match($0) }
    }

    func controls() throws -> [String: CGRect] {
        let mark = fixture.count
        fixture.write("frame")
        guard let f = fixture.wait(5, from: mark, { $0["ev"] as? String == "frame" }), let list = f["controls"] as? [[String: Any]] else {
            throw Failure("the fixture told no frame")
        }
        var out: [String: CGRect] = [:]
        for c in list where c["shown"] as? Bool == true {
            out[c["id"] as! String] = CGRect(x: c["x"] as! Double, y: c["y"] as! Double, width: c["w"] as! Double, height: c["h"] as! Double)
        }
        return out
    }

    var fixtureApp: [String: Any] { ["pid": Int(fixture.pid)] }

    /// A frame's pixel at a screen point, as (r, g, b).
    func pixel(_ frame: [String: Any], at pt: CGPoint) -> (Double, Double, Double)? {
        guard let meta = frame["meta"] as? [String: Any], let b64 = frame["jpeg"] as? String, let data = Data(base64Encoded: b64),
              let rep = NSBitmapImageRep(data: data), let origin = meta["origin"] as? [String: Any],
              let ox = origin["x"] as? Double, let oy = origin["y"] as? Double, let scale = meta["scale"] as? Double else { return nil }
        let x = Int(((Double(pt.x) - ox) / scale).rounded()), y = Int(((Double(pt.y) - oy) / scale).rounded())
        guard x >= 0, y >= 0, x < rep.pixelsWide, y < rep.pixelsHigh, let c = rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB) else { return nil }
        return (Double(c.redComponent), Double(c.greenComponent), Double(c.blueComponent))
    }

    func isBlack(_ c: (Double, Double, Double)?) -> Bool { c.map { $0.0 < 0.08 && $0.1 < 0.08 && $0.2 < 0.08 } ?? false }

    // MARK: - the stream and its change gate

    func testFramesCarryTheirFactsAndAStillScreenOnlyHeartbeats() throws {
        let mark = helper.count
        try request("ha_stream_start", ["exclude_pids": []])
        guard let first = event("frame", 5, after: mark), let meta = first["meta"] as? [String: Any] else { return XCTFail("no frame") }
        XCTAssertEqual(meta["seq"] as? Int, 1)
        XCTAssertLessThanOrEqual(max(meta["width"] as! Int, meta["height"] as! Int), 1280)
        XCTAssertNotNil(meta["changed_rect"], "the first frame is a whole change")
        let captured = meta["captured_at"] as! Double
        XCTAssertLessThan(abs(captured - Date().timeIntervalSince1970 * 1000), 5_000)
        // a still picture: about one frame a second, with no change. The fixture's window alone, with nothing focused:
        // macOS redraws its own menu bar a few seconds into a capture, and a system dialog can come up
        let blurred = fixture.count
        fixture.write("reset")
        XCTAssertNotNil(fixture.wait(5, from: blurred) { $0["ev"] as? String == "reset" })
        let alone = helper.count
        try request("ha_stream_start", ["private": fixtureApp])
        XCTAssertNotNil(event("frame", 5, after: alone, { ($0["meta"] as? [String: Any])?["private"] as? Bool == true }), "no frame of the window alone")
        Thread.sleep(forTimeInterval: 1.0)
        let still = helper.count
        Thread.sleep(forTimeInterval: 2.5)
        let beats = helper.all(from: still).filter { $0["kind"] as? String == "frame" }
        XCTAssertGreaterThanOrEqual(beats.count, 1)
        XCTAssertLessThanOrEqual(beats.count, 4)
        let changes = beats.compactMap { ($0["meta"] as? [String: Any])?["changed_rect"] }
        XCTAssertTrue(changes.isEmpty, "a still window changed: \(changes)")
        // a few typed characters are a change, with the rectangle where they went
        let c = try controls()
        let changed = helper.count
        fixture.write("reset")
        try request("ha_send", ["id": "t1", "gen": 0, "mode": "background", "app": fixtureApp,
                                "line": ["verb": "click", "at": ["x": c["search"]!.midX, "y": c["search"]!.midY], "button": "left", "count": 1]])
        try request("ha_send", ["id": "t2", "gen": 0, "mode": "background", "app": fixtureApp, "line": ["verb": "type", "text": "hello"]])
        guard let after = event("frame", 3, after: changed, { (($0["meta"] as? [String: Any])?["changed_rect"]) != nil }) else {
            return XCTFail("no changed frame after typing")
        }
        let place = after["meta"] as! [String: Any], rect = place["changed_rect"] as! [String: Int]
        let origin = place["origin"] as! [String: Any], scale = place["scale"] as! Double
        let typed = CGRect(x: origin["x"] as! Double + Double(rect["x"]!) * scale, y: origin["y"] as! Double + Double(rect["y"]!) * scale,
                           width: Double(rect["w"]!) * scale, height: Double(rect["h"]!) * scale)
        XCTAssertTrue(typed.intersects(c["search"]!), "\(typed)")
        XCTAssertLessThan(typed.height, Self.place.h / 2, "only where they went, not the whole picture")
    }

    // MARK: - password fields

    func testTheFocusedPasswordFieldIsBlackInEveryFrame() throws {
        fixture.write("focus_password")
        XCTAssertNotNil(fixture.wait(5) { $0["ev"] as? String == "password_focused" })
        Thread.sleep(forTimeInterval: 0.5)
        let c = try controls()
        guard let pw = c["password"], let user = c["username"] else { return XCTFail("the popover's fields aren't shown") }
        let mark = helper.count
        try request("ha_stream_start", [:])
        guard let frame = event("frame", 6, after: mark, { (($0["meta"] as? [String: Any])?["masked"] as? Int ?? 0) > 0 }) else {
            return XCTFail("no masked frame: \(helper.all(from: mark).map { $0["kind"] ?? "" })")
        }
        XCTAssertTrue(isBlack(pixel(frame, at: CGPoint(x: pw.midX, y: pw.midY))), "the password field is blacked out")
        XCTAssertTrue(isBlack(pixel(frame, at: CGPoint(x: pw.minX + 3, y: pw.minY + 3))))
        XCTAssertFalse(isBlack(pixel(frame, at: CGPoint(x: user.midX, y: user.midY))), "the username field is not")
        // the frame says where: a secure rect around the field's middle, in frame pixels
        let meta = frame["meta"] as! [String: Any], origin = meta["origin"] as! [String: Any], scale = meta["scale"] as! Double
        let px = (Double(pw.midX) - (origin["x"] as! Double)) / scale, py = (Double(pw.midY) - (origin["y"] as! Double)) / scale
        let secure = meta["secure"] as? [[String: Int]] ?? []
        XCTAssertTrue(secure.contains { Double($0["x"]!) <= px && px <= Double($0["x"]! + $0["w"]!) && Double($0["y"]!) <= py && py <= Double($0["y"]! + $0["h"]!) }, "\(secure)")
        // every later frame too
        Thread.sleep(forTimeInterval: 1.5)
        for f in helper.all(from: mark) where f["kind"] as? String == "frame" {
            XCTAssertTrue(isBlack(pixel(f, at: CGPoint(x: pw.midX, y: pw.midY))))
        }
    }

    func testAPasswordFieldWithoutTheFocusIsBlackToo() throws {
        fixture.write("open_popover")
        XCTAssertNotNil(fixture.wait(5) { $0["ev"] as? String == "popover_open" })
        Thread.sleep(forTimeInterval: 0.4)
        let c = try controls()
        guard let pw = c["password"] else { return XCTFail("the popover isn't shown") }
        let mark = helper.count
        try request("ha_stream_start", [:])
        guard let frame = event("frame", 6, after: mark, { (($0["meta"] as? [String: Any])?["masked"] as? Int ?? 0) > 0 }) else {
            return XCTFail("no masked frame")
        }
        XCTAssertTrue(isBlack(pixel(frame, at: CGPoint(x: pw.midX, y: pw.midY))))
    }

    func testAnAppThatStopsAnsweringHoldsFramesUntilItAnswers() throws {
        let mark = helper.count
        try request("ha_stream_start", [:])
        XCTAssertNotNil(event("frame", 6, after: mark), "frames flow first")
        let hangMark = fixture.count
        let before = helper.count
        fixture.write("hang 4")
        guard fixture.wait(3, from: hangMark, { $0["ev"] as? String == "hanging" }) != nil else { return XCTFail("the fixture didn't hang") }
        let start = Date()
        guard let held = event("held", 3, after: before, { $0["reason"] as? String == "app-hung" }) else {
            return XCTFail("no held event: \(helper.all(from: before).map { "\($0["kind"] ?? "") \($0["reason"] ?? "")" })")
        }
        // a frame is due at least every second (the heartbeat); its check gives up on the app within 0.1 s
        XCTAssertLessThan(Date().timeIntervalSince(start), 1.5)
        let heldAt = helper.index(of: held)!
        // nothing is sent while it doesn't answer
        XCTAssertNotNil(fixture.wait(6, from: hangMark) { $0["ev"] as? String == "answering" })
        let answered = helper.count
        let between = helper.all(from: heldAt, to: answered).filter { $0["kind"] as? String == "frame" }
        XCTAssertEqual(between.count, 0, "no frame while the app didn't answer")
        XCTAssertNotNil(event("released", 4, after: heldAt), "frames flow again")
    }

    // MARK: - the element table

    func testAnOpenMenuIsListedFirstAndPasswordFieldsNever() throws {
        fixture.write("open_popover")
        XCTAssertNotNil(fixture.wait(5) { $0["ev"] as? String == "popover_open" })
        Thread.sleep(forTimeInterval: 0.4)
        let area: [String: Any] = ["x": 0, "y": 0, "width": 4000, "height": 3000, "pixels_wide": 4000, "pixels_high": 3000]
        var table = try request("ha_elements", ["app": fixtureApp, "area": area])
        var rows = table["rows"] as? [[String: Any]] ?? []
        XCTAssertEqual(rows.first?["layer"] as? String, "popover", "the popover's controls first")
        XCTAssertFalse(rows.contains { ($0["label"] as? String) == "Password" || ($0["placeholder"] as? String) == "Password" })
        XCTAssertFalse(rows.contains { ($0["value"] as? String)?.contains("hunter2") ?? false })
        XCTAssertTrue(rows.contains { ($0["label"] as? String) == "Username" })
        fixture.write("reset")
        Thread.sleep(forTimeInterval: 0.3)
        fixture.write("open_menu")
        XCTAssertNotNil(fixture.wait(5) { $0["ev"] as? String == "menu_open" })
        Thread.sleep(forTimeInterval: 0.3)
        table = try request("ha_elements", ["app": fixtureApp, "area": area])
        rows = table["rows"] as? [[String: Any]] ?? []
        XCTAssertEqual(Array(rows.prefix(3)).compactMap { $0["title"] as? String }, ["Rename", "Duplicate", "Delete…"])
        XCTAssertEqual(rows.first?["layer"] as? String, "menu")
        fixture.write("reset")
    }

    func testAnElementThatChangedSinceItWasShownIsRefused() throws {
        let area: [String: Any] = ["x": 0, "y": 0, "width": 4000, "height": 3000, "pixels_wide": 4000, "pixels_high": 3000]
        let table = try request("ha_elements", ["app": fixtureApp, "area": area])
        let id = table["id"] as! String
        let rows = table["rows"] as! [[String: Any]]
        guard let archive = rows.first(where: { ($0["label"] as? String) == "Archive" || ($0["title"] as? String) == "Archive" }) else {
            return XCTFail("Archive isn't listed")
        }
        let n = archive["n"] as! Int
        let mark = fixture.count
        let pressed = try request("ha_send", ["id": "e1", "gen": 0, "mode": "background", "app": fixtureApp, "line": ["verb": "elPress"],
                                              "element": ["table": id, "n": n]])
        XCTAssertEqual(pressed["route"] as? String, "ax")
        XCTAssertNotNil(fixture.wait(3, from: mark) { $0["ev"] as? String == "archived" })
        fixture.write("relabel")
        XCTAssertNotNil(fixture.wait(3) { $0["ev"] as? String == "relabelled" })
        let after = fixture.count
        let refused = try request("ha_send", ["id": "e2", "gen": 0, "mode": "background", "app": fixtureApp, "line": ["verb": "elPress"],
                                              "element": ["table": id, "n": n]])
        XCTAssertEqual(refused["refused"] as? String, "stale-element")
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertFalse(fixture.all(from: after).contains { $0["ev"] as? String == "archived" })
    }

    func testALineMadeBeforeAStopIsNeverSent() throws {
        let c = try controls()
        try request("ha_release", ["gen": 5])
        let mark = fixture.count
        let r = try request("ha_send", ["id": "g1", "gen": 4, "mode": "background", "app": fixtureApp,
                                        "line": ["verb": "click", "at": ["x": c["archive"]!.midX, "y": c["archive"]!.midY], "button": "left", "count": 1]])
        XCTAssertEqual(r["refused"] as? String, "stopped")
        Thread.sleep(forTimeInterval: 0.4)
        XCTAssertFalse(fixture.all(from: mark).contains { $0["ev"] as? String == "archived" })
        let ok = try request("ha_send", ["id": "g2", "gen": 5, "mode": "background", "app": fixtureApp,
                                         "line": ["verb": "click", "at": ["x": c["archive"]!.midX, "y": c["archive"]!.midY], "button": "left", "count": 1]])
        XCTAssertEqual(ok["ok"] as? Bool, true)
        XCTAssertNotNil(fixture.wait(3, from: mark) { $0["ev"] as? String == "archived" })
    }

    func testFocusIsReportedTaggedWithTheLine() throws {
        let c = try controls()
        let mark = helper.count
        try request("ha_send", ["id": "f1", "gen": 0, "mode": "background", "app": fixtureApp,
                                "line": ["verb": "click", "at": ["x": c["search"]!.midX, "y": c["search"]!.midY], "button": "left", "count": 1]])
        guard let focus = event("focus", 3, after: mark, { $0["cmd_id"] as? String == "f1" }) else { return XCTFail("no focus report") }
        XCTAssertEqual(focus["secure"] as? Bool, false)
        XCTAssertTrue(["searchfield", "textfield"].contains(focus["role"] as? String ?? ""), "\(focus)")
    }

    func testSelectAllThenTypeReplacesTheFieldInPlace() throws {
        let c = try controls()
        fixture.write("reset")
        try request("ha_send", ["id": "s1", "gen": 0, "mode": "background", "app": fixtureApp,
                                "line": ["verb": "click", "at": ["x": c["message"]!.midX, "y": c["message"]!.midY], "button": "left", "count": 1]])
        try request("ha_send", ["id": "s2", "gen": 0, "mode": "background", "app": fixtureApp, "line": ["verb": "type", "text": "first draft"]])
        let selected = try request("ha_send", ["id": "s3", "gen": 0, "mode": "background", "app": fixtureApp, "line": ["verb": "press", "keys": ["cmd", "a"]]])
        XCTAssertEqual(selected["route"] as? String, "ax")
        let mark = fixture.count
        let replaced = try request("ha_send", ["id": "s4", "gen": 0, "mode": "background", "app": fixtureApp, "line": ["verb": "type", "text": "final"]])
        XCTAssertEqual(replaced["verified"] as? Bool, true)
        XCTAssertNotNil(fixture.wait(3, from: mark) { $0["ev"] as? String == "text" && $0["value"] as? String == "final" })
    }

    func testTheSameStartAgainLeavesTheStreamRunning() throws {
        let first = try request("ha_stream_start", ["see_appu": false])
        XCTAssertNil(first["already"])
        let again = try request("ha_stream_start", ["see_appu": false])
        XCTAssertEqual(again["already"] as? Bool, true)
        XCTAssertEqual(again["display_id"] as? Int, first["display_id"] as? Int)
        let mark = helper.count
        XCTAssertNotNil(event("frame", 3, after: mark), "frames keep coming")
        let other = try request("ha_stream_start", ["private": fixtureApp])
        XCTAssertNil(other["already"], "a different start starts again")
        XCTAssertNotNil(other["private"])
    }

    // MARK: - text for one field

    /// The fixture's window in front at a screen point.
    func windowId(at pt: CGPoint) throws -> Int {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        for w in list where w[kCGWindowOwnerPID as String] as? Int == Int(fixture.pid) {
            guard let b = w[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b), r.contains(pt) else { continue }
            return w[kCGWindowNumber as String] as! Int
        }
        throw Failure("no window of the fixture at \(pt)")
    }

    func testTextForOneFieldGoesIntoThatFieldOnly() throws {
        // a popover's fields are its window's to accessibility, and to the driver that lists them
        guard let search = try controls()["search"] else { return XCTFail("the window isn't shown") }
        let win = try windowId(at: CGPoint(x: search.midX, y: search.midY))
        var pw = CGRect.zero, user = CGRect.zero, submit = CGRect.zero
        func open() throws {
            let mark = fixture.count
            fixture.write("open_popover")
            XCTAssertNotNil(fixture.wait(5, from: mark) { $0["ev"] as? String == "popover_open" })
            Thread.sleep(forTimeInterval: 0.4)
            let c = try controls()
            guard let p = c["password"], let u = c["username"], let s = c["signin_submit"] else { throw Failure("the popover isn't shown") }
            (pw, user, submit) = (p, u, s)
        }
        func at(_ x: CGFloat, _ y: CGFloat, _ more: [String: Any] = [:]) -> [String: Any] {
            ["pid": Int(fixture.pid), "window_id": win, "x": Double(x), "y": Double(y)].merging(more) { $1 }
        }
        /// Presses Sign in, which closes the popover: what its fields held.
        func signedIn() throws -> [String: Any]? {
            let mark = fixture.count
            try request("ha_send", ["id": "in\(mark)", "gen": 0, "mode": "background", "app": fixtureApp,
                                    "line": ["verb": "click", "at": ["x": submit.midX, "y": submit.midY], "button": "left", "count": 1]])
            return fixture.wait(3, from: mark) { $0["ev"] as? String == "signin" }
        }
        try open()
        XCTAssertEqual(try request("window_field", at(pw.midX, pw.midY))["secure"] as? Bool, true)
        XCTAssertEqual(try request("window_field", at(user.midX, user.midY))["secure"] as? Bool, false)
        // not a password field, not a field at all, and a password field that isn't where it was seen
        for (x, y) in [(user.midX, user.midY), (submit.midX, submit.midY), (pw.midX, pw.midY + 8)] {
            XCTAssertThrowsError(try request("window_type", at(x, y, ["text": "made-up-1234", "only": "password"]))) { XCTAssertTrue("\($0)".contains("wrong_field"), "\($0)") }
        }
        XCTAssertThrowsError(try request("window_type", at(submit.midX, submit.midY, ["text": "made-up-1234", "only": "field"]))) { XCTAssertTrue("\($0)".contains("wrong_field"), "\($0)") }
        let none = try signedIn()
        XCTAssertEqual(none?["user"] as? String, "", "nothing was typed")
        XCTAssertEqual(none?["passwordLength"] as? Int, 0, "nothing was typed")
        Thread.sleep(forTimeInterval: 0.5)
        try open()
        try request("window_type", at(user.midX, user.midY, ["text": "ada", "only": "field"]))
        try request("window_type", at(pw.midX, pw.midY, ["text": "made-up-1234", "only": "password"]))
        let both = try signedIn()
        XCTAssertEqual(both?["user"] as? String, "ada")
        XCTAssertEqual(both?["passwordLength"] as? Int, 12)
    }

    // MARK: - scrolling

    /// Where the list ends up after a scroll line, in points (the last report once it has settled).
    func scrolled(_ list: Lines, _ line: [String: Any], mode: String, id: String) throws -> Int {
        let mark = list.count
        let r = try request("ha_send", ["id": id, "gen": 0, "mode": mode, "app": ["pid": Int(list.pid)], "line": line])
        XCTAssertEqual(r["ok"] as? Bool, true, "\(r)")
        Thread.sleep(forTimeInterval: 0.8)
        return list.all(from: mark).last { $0["ev"] as? String == "scroll" }?["pos"] as? Int ?? -1
    }

    func testOneNotchIsOneWheelClick() throws {
        guard let bin = ProcessInfo.processInfo.environment["FIXTURE_BIN"] else { return }
        let place = (x: 760.0, y: 120.0, w: 420.0, h: 420.0)
        let list = try Lines(bin, ["target", "\(place.x)", "\(place.y)", "\(place.w)", "\(place.h)"])
        extra.append(list)
        XCTAssertNotNil(list.wait(5) { $0["ev"] as? String == "ready" })
        list.write("front")
        Thread.sleep(forTimeInterval: 0.8)
        let at: [String: Any] = ["x": place.x + place.w / 2, "y": place.y + 28 + 112 + (place.h - 28 - 128) / 2]
        for mode in ["drive", "background"] {
            list.write("reset")
            Thread.sleep(forTimeInterval: 0.4)
            let one = try scrolled(list, ["verb": "scroll", "at": at, "dx": 0, "dy": 1], mode: mode, id: "\(mode)-1")
            let four = try scrolled(list, ["verb": "scroll", "at": at, "dx": 0, "dy": 3], mode: mode, id: "\(mode)-3")
            print("heyappu-measure \(mode): one wheel click moved \(one) points, four moved \(four)")
            XCTAssertGreaterThan(one, 0, "\(mode): one notch scrolled the list down")
            XCTAssertGreaterThan(four, one, "\(mode): three more notches scrolled further")
            let back = try scrolled(list, ["verb": "scroll", "at": at, "dx": 0, "dy": -4], mode: mode, id: "\(mode)-back")
            XCTAssertLessThan(back, four, "\(mode): negative notches scroll back up")
        }
    }

    // MARK: - Private mode

    func testPrivateFramesShowOnlyTheSharedApp() throws {
        let c = try controls()
        let mark = helper.count
        try request("ha_stream_start", ["private": fixtureApp])
        guard let frame = event("frame", 6, after: mark), let meta = frame["meta"] as? [String: Any] else { return XCTFail("no frame") }
        XCTAssertEqual(meta["private"] as? Bool, true)
        XCTAssertGreaterThanOrEqual(meta["windows"] as? Int ?? 0, 1)
        // cropped to the window, 8 points around it
        let origin = meta["origin"] as! [String: Any]
        XCTAssertEqual(origin["x"] as! Double, Self.place.x - 8, accuracy: 2)
        XCTAssertFalse(isBlack(pixel(frame, at: CGPoint(x: c["archive"]!.midX, y: c["archive"]!.midY))))
        // the padding outside the window is black
        XCTAssertTrue(isBlack(pixel(frame, at: CGPoint(x: Self.place.x - 5, y: Self.place.y + 100))))
    }

    func testPrivateDriveKeysNeverReachAnotherApp() throws {
        guard let otherBin = ProcessInfo.processInfo.environment["FIXTURE_BIN"] else { return }
        // another app in front of the shared one
        let other = try Lines(otherBin, ["target", "760", "120", "420", "300"])
        extra.append(other)
        XCTAssertNotNil(other.wait(5) { $0["ev"] as? String == "ready" })
        other.write("front")
        Thread.sleep(forTimeInterval: 0.8)
        let mark = other.count
        let r = try request("ha_send", ["id": "p1", "gen": 0, "mode": "drive", "private": true, "app": fixtureApp, "line": ["verb": "type", "text": "leak"]])
        XCTAssertEqual(r["refused"] as? String, "off-target")
        let k = try request("ha_send", ["id": "p2", "gen": 0, "mode": "drive", "private": true, "app": fixtureApp, "line": ["verb": "press", "keys": ["x"]]])
        XCTAssertEqual(k["refused"] as? String, "off-target")
        // a click on the other app's window is refused too
        let click = try request("ha_send", ["id": "p3", "gen": 0, "mode": "drive", "private": true, "app": fixtureApp,
                                            "line": ["verb": "click", "at": ["x": 900, "y": 250], "button": "left", "count": 1]])
        XCTAssertEqual(click["refused"] as? String, "off-target")
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertFalse(other.all(from: mark).contains { ($0["ev"] as? String) == "text" && !(($0["value"] as? String) ?? "").isEmpty })
        XCTAssertFalse(other.all(from: mark).contains { ($0["ev"] as? String) == "click" })
    }

    // MARK: - the standing tap

    func testEscOnceThenTwiceIsSaid() throws {
        do { try request("ha_tap_start", ["tolerance": "standard"]) } catch { throw XCTSkip("the tap needs Input Monitoring here: \(error)") }
        let mark = helper.count
        for _ in 0..<2 {
            for down in [true, false] { CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: down)?.post(tap: .cghidEventTap) }
            Thread.sleep(forTimeInterval: 0.2)
        }
        guard let one = event("escape", 3, after: mark, { $0["count"] as? Int == 1 }) else { throw XCTSkip("no keys reached the tap here") }
        XCTAssertNotNil(event("escape", 3, after: helper.index(of: one)!) { $0["count"] as? Int == 2 })
    }
}

/// A child process spoken to in JSON lines.
final class Lines: @unchecked Sendable {
    private let process = Process()
    private let input = Pipe()
    private let output = Pipe()
    private let lock = NSCondition()
    private var lines: [[String: Any]] = []
    private var buffer = Data()

    init(_ path: String, _ args: [String]) throws {
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = args
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.standardError
        output.fileHandleForReading.readabilityHandler = { [weak self] h in self?.take(h.availableData) }
        try process.run()
    }

    var pid: Int32 { process.processIdentifier }

    private func take(_ data: Data) {
        lock.lock()
        buffer.append(data)
        while let nl = buffer.firstIndex(of: 0x0A) {
            let line = buffer[buffer.startIndex..<nl]
            buffer.removeSubrange(buffer.startIndex...nl)
            if let obj = try? JSONSerialization.jsonObject(with: line) as? [String: Any] { lines.append(obj) }
        }
        lock.broadcast()
        lock.unlock()
    }

    func send(_ obj: [String: Any]) {
        guard var d = try? JSONSerialization.data(withJSONObject: obj) else { return }
        d.append(0x0A)
        input.fileHandleForWriting.write(d)
    }

    func write(_ text: String) { input.fileHandleForWriting.write(Data((text + "\n").utf8)) }

    var count: Int {
        lock.lock()
        defer { lock.unlock() }
        return lines.count
    }

    func all(from: Int, to: Int? = nil) -> [[String: Any]] {
        lock.lock()
        defer { lock.unlock() }
        let end = min(to ?? lines.count, lines.count)
        return from < end ? Array(lines[from..<end]) : []
    }

    func index(of obj: [String: Any]) -> Int? {
        lock.lock()
        defer { lock.unlock() }
        return lines.firstIndex { NSDictionary(dictionary: $0).isEqual(to: obj) }
    }

    func wait(_ timeout: Double, from: Int = 0, _ match: ([String: Any]) -> Bool) -> [String: Any]? {
        let deadline = Date().addingTimeInterval(timeout)
        lock.lock()
        defer { lock.unlock() }
        var seen = from
        while true {
            while seen < lines.count {
                if match(lines[seen]) { return lines[seen] }
                seen += 1
            }
            if !lock.wait(until: deadline) { return nil }
        }
    }

    func stop() {
        output.fileHandleForReading.readabilityHandler = nil
        if process.isRunning { process.terminate() }
    }
}
#endif
