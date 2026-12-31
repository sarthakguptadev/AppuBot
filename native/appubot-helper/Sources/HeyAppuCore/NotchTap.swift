import Foundation

/// Tells a finger tapping the MacBook's notch from everything else, out of three readings the Mac already takes: the
/// case jolts as the finger lands, the light sensor beside the camera goes dim under it and comes back as it lifts, and
/// the lid stays where it is. Typing or a bump has no dim light, a shadow has no jolt, and a hand that moves the screen
/// moves the lid. The tap counts as the finger lifts.
public struct NotchTapDetector {
    public enum Sensitivity: String, CaseIterable, Sendable {
        case gentle, standard, firm
        /// how much stronger than the lightest tap that counts at `standard`
        var strength: Double { switch self { case .gentle: return 0.7; case .standard: return 1; case .firm: return 1.8 } }
        var shade: Double { switch self { case .gentle: return 0.13; case .standard: return 0.17; case .firm: return 0.26 } }
    }

    /// the least the light falls, in lux: a dark room's sensor flickers
    static let dimLux = 0.12
    /// the hand shades the sensor on its way in, up to this long before it lands; the light is read ten times a second,
    /// so it may also show a little after
    static let before = 0.75, after = 0.25
    /// the finger has lifted when this much of the light is back, or at the latest this long after it landed (a hand
    /// held over the notch between taps)
    static let back = 0.6, latest = 0.5
    /// the room's light is what the sensor saw most of over this long, so a hand resting there doesn't become the room
    static let roomOver = 6.0
    static let restBetween = 0.3
    /// this soon after a tap, the next one is about as hard; a lighter jolt is the hand drawing back
    static let soon = 0.8, asHard = 0.6
    static let lidSettles = 3.0

    private let shade: Double
    private var lights: [(t: Double, lux: Double)] = []
    private var landed: Double?
    /// how hard this finger landed, and the one before, in g
    private var force = 0.0, lastForce = 0.0
    private var shake: Shake
    private var turn: Shake
    private var joltForce = 0.0
    private var shaken = -Double.infinity
    private var turned = -Double.infinity
    private var lid: Double?
    private var lidMoved = -Double.infinity
    private var lastTap = -Double.infinity

    public init(_ sensitivity: Sensitivity = .standard) {
        shade = sensitivity.shade
        shake = Shake(least: 0.006 * sensitivity.strength, over: 4 * sensitivity.strength)
        turn = Shake(least: 0.8 * sensitivity.strength, over: 4 * sensitivity.strength)
    }

    /// the lid's angle in degrees (a few times a second)
    public mutating func lidAngle(_ degrees: Double, at t: Double) {
        guard let was = lid else { lid = degrees; return }
        // a tap alone tips the reading by a degree
        if abs(degrees - was) >= 2 { lidMoved = t; lid = degrees }
    }

    /// acceleration, in g
    public mutating func moved(_ x: Double, _ y: Double, _ z: Double, at t: Double) {
        guard let g = shake.add(x, y, z, at: t) else { return }
        shaken = t
        if let at = landed, t - at < 0.15 { force = max(force, g) }
        joltForce = g
        jolt(at: t)
    }

    /// rotation, in degrees a second
    public mutating func rotated(_ x: Double, _ y: Double, _ z: Double, at t: Double) {
        guard turn.add(x, y, z, at: t) != nil else { return }
        turned = t
        jolt(at: t)
    }

    /// a jolt is felt by both sensors at once
    private mutating func jolt(at t: Double) {
        if landed == nil, abs(shaken - turned) <= 0.05, t - lastTap >= Self.restBetween { landed = t; force = joltForce }
    }

    /// the light by the camera, in lux; true as the finger of a tap lifts
    public mutating func light(_ lux: Double, at t: Double) -> Bool {
        guard lux.isFinite, lux >= 0, t > (lights.last?.t ?? -.infinity) else { return false }
        if let last = lights.last, t - last.t > 1 { lights.removeAll(); landed = nil }
        lights.append((t, lux))
        lights.removeAll { t - $0.t > Self.roomOver }
        guard let at = landed else { return false }
        guard lights.count >= 5, t - lidMoved >= Self.lidSettles else { landed = nil; return false }
        let room = lights.map(\.lux).sorted()[lights.count * 3 / 4]
        // each tap has a shade of its own, later than the tap before it
        let low = lights.filter { $0.t >= at - Self.before && $0.t > lastTap }.map(\.lux).min() ?? lux
        guard room - low >= max(Self.dimLux, room * shade) else {
            if t - at > Self.after { landed = nil }
            return false
        }
        guard lux >= low + (room - low) * Self.back || t - at >= Self.latest else { return false }
        landed = nil
        if at - lastTap < Self.soon, force < lastForce * Self.asHard { return false }
        lastTap = t
        lastForce = force
        return true
    }
}

/// How strongly one sensor shakes, against how it usually does: the part of its reading that changes fast, in 15 ms pieces;
/// nil while it is no more than that.
private struct Shake {
    let least: Double, over: Double
    private var slow: (Double, Double, Double)?
    private var last = 0.0, began = 0.0, sum = 0.0, count = 0.0
    private var usual: Double?

    init(least: Double, over: Double) { self.least = least; self.over = over }

    mutating func add(_ x: Double, _ y: Double, _ z: Double, at t: Double) -> Double? {
        guard let s = slow, t > last, t - last < 0.1 else {
            slow = (x, y, z); last = t; began = t; sum = 0; count = 0
            return nil
        }
        let a = 1 - exp(-(t - last) / 0.018)
        let d = (x - s.0, y - s.1, z - s.2)
        slow = (s.0 + d.0 * a, s.1 + d.1 * a, s.2 + d.2 * a)
        last = t
        sum += d.0 * d.0 + d.1 * d.1 + d.2 * d.2
        count += 1
        guard t - began >= 0.015 else { return nil }
        let strength = (sum / count).squareRoot()
        began = t; sum = 0; count = 0
        let was = usual ?? strength
        // falls to a quieter level quickly and rises slowly, so a tap doesn't raise the bar for itself
        usual = was + (strength - was) * (strength < was ? 0.1 : 0.0005)
        return strength >= max(least, was * over) ? strength : nil
    }
}
