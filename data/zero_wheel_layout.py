"""Map a zeta-zero index to a deterministic 2D point on James's 360-degree wheel.

Math: zero n (rho = 1/2 + i*t_n) is placed at polar angle = the prime spoke p < 360
closest to 360*frac(t_n) degrees, and radius = t_n / t_max, then scaled to the map.
So all nodes sit on the 72 prime-spoke corridors, ordered outward by height t_n.
"""
import json, math, os

PRIME_SPOKES = [p for p in range(2, 360) if all(p % d for d in range(2, int(p**0.5) + 1))]  # 72 primes

def load_zeros(path=os.path.join(os.path.dirname(__file__), "zeta_zeros.json")):
    with open(path) as f:
        return [float(z["t"]) for z in json.load(f)["zeros"]]

def zero_to_xy(n, zeros, width=1.0, height=1.0):
    """n is 1-based. Returns (x, y) inside a width x height map, center = wheel core."""
    t = zeros[n - 1]
    target = (t % 1.0) * 360.0
    spoke = min(PRIME_SPOKES, key=lambda p: min(abs(p - target), 360 - abs(p - target)))
    r = t / zeros[-1]                      # 0..1, grows outward with t_n
    a = math.radians(spoke)
    return (width / 2 + r * (width / 2) * math.cos(a),
            height / 2 - r * (height / 2) * math.sin(a))

if __name__ == "__main__":
    z = load_zeros()
    assert len(PRIME_SPOKES) == 72
    for n in (1, 2, 3, 1000):
        print(n, z[n - 1], zero_to_xy(n, z, 1000, 1000))
    assert zero_to_xy(7, z) == zero_to_xy(7, z)  # deterministic
