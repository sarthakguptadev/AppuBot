/// Finds the sensitivity that suits this Mac, this room and this finger: a few seconds of keeping still, five taps, then
/// two passes of the finger over the notch without touching it. All three sensitivities feel it at the same time, and
/// the one picked felt each tap once and nothing else. Of the readings it keeps only the light of the first seconds, to
/// know the room, and it says each step as it starts.
public struct NotchCalibration {
    public enum Failure: String, Sendable {
        /// the screen moved
        case lid
        /// too little light for a finger to take any
        case dark
        /// the room's light changed
        case light
        /// a tap wasn't felt, or not once
        case taps
        /// a pass wasn't seen, or felt like a tap
        case pass
        /// the sensors say nothing
        case sensors
    }
    public enum Event: Equatable, Sendable {
        case still
        /// so many taps are in; `next`: the next one may come
        case taps(Int, next: Bool)
        case passes(Int, next: Bool)
        case picked(NotchTapDetector.Sensitivity)
        case failed(Failure)
    }

    static let taps = 5, passes = 2
    static let stillFor = 4.0
    /// after a tap or a pass, as long as the hand drawing back could count for another
    static let rest = 1.0
    /// a step nothing came in ends after this long
    static let patience = 10.0
    /// a room darker than this has too little light for a finger to take, in lux
    static let darkest = 0.5
    /// a lamp turned on: the light is this much over what the room had
    static let brighter = 1.3
    /// the first that fits, in this order: when Standard doesn't, the one that takes less for a tap comes last
    static let order: [NotchTapDetector.Sensitivity] = [.standard, .firm, .gentle]

    private enum Phase { case still, tap, pass }
    private var phase = Phase.still
    private var done = 0
    private var since: Double?
    /// what came in this step came at this time; the step ends once the hand has drawn back
    private var came: Double?
    private var detectors = NotchTapDetector.Sensitivity.allCases.map { (of: $0, feels: NotchTapDetector($0)) }
    /// taps felt in this step, by sensitivity
    private var felt: [NotchTapDetector.Sensitivity: Int] = [:]
    private var fits = Set(NotchTapDetector.Sensitivity.allCases)
    private var stillLights: [Double] = []
    private var room = 0.0
    private var lamp = false
    private var lid: Double?
    /// a pass: the light was clear, then dim, then clear
    private var clear = false, dim = false
    private var over = false

    public init() {}

    /// the lid's angle in degrees
    public mutating func lidAngle(_ degrees: Double, at t: Double) -> [Event] {
        for i in detectors.indices { detectors[i].feels.lidAngle(degrees, at: t) }
        if let lid, abs(degrees - lid) >= 2 { return over ? [] : fail(.lid) }
        lid = lid ?? degrees
        return tick(t)
    }

    /// acceleration, in g
    public mutating func moved(_ x: Double, _ y: Double, _ z: Double, at t: Double) -> [Event] {
        for i in detectors.indices { detectors[i].feels.moved(x, y, z, at: t) }
        return tick(t)
    }

    /// rotation, in degrees a second
    public mutating func rotated(_ x: Double, _ y: Double, _ z: Double, at t: Double) -> [Event] {
        for i in detectors.indices { detectors[i].feels.rotated(x, y, z, at: t) }
        return tick(t)
    }

    /// the light by the camera, in lux
    public mutating func light(_ lux: Double, at t: Double) -> [Event] {
        guard lux.isFinite, lux >= 0 else { return tick(t) }
        var said: [Event] = []
        for i in detectors.indices where detectors[i].feels.light(lux, at: t) { felt[detectors[i].of, default: 0] += 1 }
        switch phase {
        case .still:
            stillLights.append(lux)
        case .tap:
            if came == nil, !felt.isEmpty { came = t; done += 1; said = over ? [] : [.taps(done, next: false)] }
        case .pass:
            let fall = max(NotchTapDetector.dimLux, room * NotchTapDetector.Sensitivity.gentle.shade)
            if lux <= room - fall { dim = clear } else {
                if dim, came == nil { came = t; done += 1; said = over ? [] : [.passes(done, next: false)] }
                clear = true
                dim = false
            }
        }
        if phase != .still, lux > room * Self.brighter + NotchTapDetector.dimLux { lamp = true }
        return said + tick(t)
    }

    /// Time goes by: steps end by it, also when the sensors are silent.
    public mutating func tick(_ t: Double) -> [Event] {
        guard !over else { return [] }
        guard let since else { self.since = t; return [.still] }
        if let came {
            guard t - came >= Self.rest else { return [] }
            let once = phase == .tap ? 1 : 0
            fits = fits.filter { felt[$0, default: 0] == once }
            guard !fits.isEmpty else { return fail(lamp ? .light : phase == .tap ? .taps : .pass) }
            if phase == .tap { return done < Self.taps ? next(.tap, t) : next(.pass, t, from: 0) }
            if done < Self.passes { return next(.pass, t) }
            over = true
            return [.picked(Self.order.first(where: fits.contains)!)]
        }
        if phase == .still {
            guard t - since >= Self.stillFor else { return [] }
            guard stillLights.count >= 10 else { return fail(.sensors) }
            room = stillLights.sorted()[stillLights.count / 2]
            guard room >= Self.darkest else { return fail(.dark) }
            let unsteady = max(NotchTapDetector.dimLux, room * NotchTapDetector.Sensitivity.gentle.shade)
            guard stillLights.allSatisfy({ abs($0 - room) < unsteady }) else { return fail(.light) }
            fits = fits.filter { felt[$0] == nil }
            return next(.tap, t)
        }
        guard t - since >= Self.patience else { return [] }
        // the light never came back to what it was: the room is darker now
        return fail(lamp || (phase == .pass && !clear) ? .light : phase == .tap ? .taps : .pass)
    }

    private mutating func next(_ phase: Phase, _ t: Double, from: Int? = nil) -> [Event] {
        self.phase = phase
        done = from ?? done
        since = t
        came = nil
        felt = [:]
        clear = false
        dim = false
        return [phase == .tap ? .taps(done, next: true) : .passes(done, next: true)]
    }

    private mutating func fail(_ why: Failure) -> [Event] {
        over = true
        return [.failed(why)]
    }
}
