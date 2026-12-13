// The entries of `by_hash::REFLECTION_WEIGHTS` (adapted from mythical-larp).
// TemporalResolve2_Opaque_FrameStatistics (71883e40620a567a): each of the five
// unrolled rows uses a half-precision FMA for the denominator of the moment
// weight. Give nearby rays more influence with 1/(1 + 2*d^2) instead of
// 1/(1 + 5*d^2) to stabilize noisy reflections at night.
{
    const fn weight(from: usize) -> Code {
        Code {
            len: 8512,
            fnv: 0x425f_4f8e_ab8c_7578,
            from,
            to: from + 4,
            words: &[0x4000],
            every_host: true,
        }
    }
    &[weight(0x894), weight(0x964), weight(0xa34), weight(0xb04), weight(0xbd4)]
}
