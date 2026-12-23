//! Places the notes of the graph view.
//!
//! A force simulation in the way of d3-force: linked notes attract, all
//! notes repel, and a weak pull keeps separate groups together. A quadtree
//! makes one step `n log n`, so 10,000 notes stay possible. There is no
//! random number: the same library always gives the same picture.

const LINK_LENGTH: f32 = 40.0;
const REPULSION: f32 = 60.0;
const PULL: f32 = 0.06;
const FRICTION: f32 = 0.6;
/// Notes on the same place would split a square for ever.
const MAX_TREE_DEPTH: u8 = 24;

type Point = (f32, f32);

pub fn layout(count: usize, links: &[(usize, usize)]) -> Vec<Point> {
    let mut places: Vec<Point> = (0..count).map(start).collect();
    let mut speeds: Vec<Point> = vec![(0.0, 0.0); count];
    let mut degrees = vec![0_f32; count];
    for &(a, b) in links {
        degrees[a] += 1.0;
        degrees[b] += 1.0;
    }
    let steps = steps(count);
    // From 1 to 0.001 over all steps.
    let cooling = 0.001_f32.powf(1.0 / steps as f32);
    let mut heat = 1.0;
    for _ in 0..steps {
        heat *= cooling;
        for &(a, b) in links {
            let dx = places[b].0 + speeds[b].0 - places[a].0 - speeds[a].0;
            let dy = places[b].1 + speeds[b].1 - places[a].1 - speeds[a].1;
            let length = dx.hypot(dy).max(0.01);
            let strength = heat / degrees[a].min(degrees[b]);
            let pull = (length - LINK_LENGTH) / length * strength;
            // The note with more links moves less.
            let share = degrees[a] / (degrees[a] + degrees[b]);
            speeds[b].0 -= dx * pull * share;
            speeds[b].1 -= dy * pull * share;
            speeds[a].0 += dx * pull * (1.0 - share);
            speeds[a].1 += dy * pull * (1.0 - share);
        }
        let tree = Tree::new(&places);
        for (i, speed) in speeds.iter_mut().enumerate() {
            let push = tree.push(i, places[i]);
            speed.0 += (push.0 * REPULSION - places[i].0 * PULL) * heat;
            speed.1 += (push.1 * REPULSION - places[i].1 * PULL) * heat;
        }
        for (place, speed) in places.iter_mut().zip(&mut speeds) {
            speed.0 *= FRICTION;
            speed.1 *= FRICTION;
            place.0 += speed.0;
            place.1 += speed.1;
        }
    }
    // One decimal is less than a pixel, and it halves the answer.
    let round = |v: f32| (v * 10.0).round() / 10.0;
    places.iter().map(|p| (round(p.0), round(p.1))).collect()
}

/// A big library gets fewer steps: its picture needs less detail.
fn steps(count: usize) -> u32 {
    match count {
        0..=500 => 300,
        501..=3_000 => 150,
        _ => 60,
    }
}

/// A sunflower spiral: even, and no two notes on one place.
fn start(i: usize) -> Point {
    let radius = 10.0 * (0.5 + i as f32).sqrt();
    let angle = i as f32 * 2.399_963;
    (radius * angle.cos(), radius * angle.sin())
}

#[derive(Clone, Copy, Default)]
struct Square {
    /// Sum of the places; divided by `mass` it is the centre.
    sum: Point,
    mass: f32,
    /// The first of four squares below this one, or 0.
    children: usize,
    /// The only note here, plus one; 0 when there is none or more than one.
    note: usize,
}

struct Tree {
    squares: Vec<Square>,
    origin: Point,
    size: f32,
}

impl Tree {
    fn new(places: &[Point]) -> Self {
        let fold = |f: fn(f32, f32) -> f32, start: f32| {
            places
                .iter()
                .fold((start, start), |(x, y), p| (f(x, p.0), f(y, p.1)))
        };
        let low = fold(f32::min, f32::INFINITY);
        let high = fold(f32::max, f32::NEG_INFINITY);
        let mut tree = Self {
            squares: vec![Square::default()],
            origin: low,
            size: (high.0 - low.0).max(high.1 - low.1).max(1.0) * 1.001,
        };
        for (i, place) in places.iter().enumerate() {
            tree.insert(i, *place, places);
        }
        tree
    }

    fn insert(&mut self, note: usize, place: Point, places: &[Point]) {
        let (mut at, mut origin, mut size) = (0, self.origin, self.size);
        for depth in 0.. {
            let square = &mut self.squares[at];
            let was_empty = square.mass == 0.0;
            square.mass += 1.0;
            square.sum.0 += place.0;
            square.sum.1 += place.1;
            if was_empty {
                square.note = note + 1;
                return;
            }
            if depth == MAX_TREE_DEPTH {
                square.note = 0;
                return;
            }
            let other = std::mem::take(&mut square.note);
            if square.children == 0 {
                let first = self.squares.len();
                self.squares[at].children = first;
                self.squares.extend([Square::default(); 4]);
            }
            let first = self.squares[at].children;
            size /= 2.0;
            if other > 0 {
                let (quarter, _) = quarter(places[other - 1], origin, size);
                let below = &mut self.squares[first + quarter];
                below.mass = 1.0;
                below.sum = places[other - 1];
                below.note = other;
            }
            let (quarter, next) = quarter(place, origin, size);
            at = first + quarter;
            origin = next;
        }
    }

    /// The push of all other notes on this one.
    fn push(&self, note: usize, place: Point) -> Point {
        let mut push = (0.0, 0.0);
        let mut open = vec![(0, self.size)];
        while let Some((at, size)) = open.pop() {
            let square = &self.squares[at];
            if square.mass == 0.0 || square.note == note + 1 {
                continue;
            }
            let dx = place.0 - square.sum.0 / square.mass;
            let dy = place.1 - square.sum.1 / square.mass;
            let distance = dx * dx + dy * dy;
            // A square that is smaller than its distance counts as one point.
            if square.children == 0 || size * size < distance {
                let force = square.mass / distance.max(1.0);
                push.0 += dx * force;
                push.1 += dy * force;
            } else {
                open.extend((0..4).map(|i| (square.children + i, size / 2.0)));
            }
        }
        push
    }
}

/// Which quarter of a square holds the place, and where the quarter starts.
fn quarter(place: Point, origin: Point, half: f32) -> (usize, Point) {
    let right = place.0 >= origin.0 + half;
    let below = place.1 >= origin.1 + half;
    let next = (
        origin.0 + if right { half } else { 0.0 },
        origin.1 + if below { half } else { 0.0 },
    );
    (usize::from(right) + 2 * usize::from(below), next)
}

#[cfg(test)]
mod tests {
    use super::{layout, start, steps, Point, Square, Tree};

    fn distance(a: Point, b: Point) -> f32 {
        (a.0 - b.0).hypot(a.1 - b.1)
    }

    #[test]
    fn linked_notes_are_near_and_others_are_not() {
        // Two groups of four, each fully linked.
        let mut links = Vec::new();
        for group in [0, 4] {
            for a in 0..4 {
                links.extend((a + 1..4).map(|b| (group + a, group + b)));
            }
        }
        let places = layout(8, &links);
        let inside = distance(places[0], places[1]);
        let between = distance(places[0], places[4]);
        assert!(inside * 1.5 < between, "{inside} {between}");
        assert_eq!(places, layout(8, &links), "the same picture each time");
    }

    /// The contract is the same picture everywhere. The numbers come
    /// from a run; change them only together with a look at the graph.
    #[test]
    fn a_small_library_has_this_picture() {
        let links = [(0, 1), (0, 2), (0, 3), (3, 4), (5, 4)];
        let places = layout(7, &links);
        let pinned = [
            (54.0, 10.8),
            (14.1, 3.0),
            (41.9, -30.6),
            (12.8, 33.7),
            (-25.6, 4.0),
            (-25.3, -39.2),
            (-44.2, 53.3),
        ];
        for (got, want) in places.iter().zip(pinned) {
            assert!(distance(*got, want) < 0.3, "{got:?} {want:?}");
        }
    }

    #[test]
    fn the_start_is_a_spiral() {
        let near = |a: Point, b: Point| distance(a, b) < 0.01;
        assert!(near(start(0), (7.071, 0.0)), "{:?}", start(0));
        assert!(near(start(1), (-9.031, 8.273)), "{:?}", start(1));
        assert!(near(start(4), (-20.889, -3.695)), "{:?}", start(4));
    }

    #[test]
    fn a_big_library_gets_fewer_steps() {
        let of = [0, 500, 501, 3_000, 3_001].map(steps);
        assert_eq!(of, [300, 300, 150, 150, 60]);
    }

    /// One square of size 4 with four notes, seen from different distances.
    #[test]
    fn a_far_group_counts_as_one_point_and_a_near_one_does_not() {
        let group = |sum, note| Square {
            sum,
            mass: 1.0,
            children: 0,
            note,
        };
        let tree = Tree {
            squares: vec![
                Square {
                    sum: (4.0, 0.0),
                    mass: 2.0,
                    children: 1,
                    note: 0,
                },
                group((0.0, 0.0), 1),
                group((4.0, 0.0), 2),
                Square::default(),
                Square::default(),
            ],
            origin: (0.0, 0.0),
            size: 4.0,
        };
        // The centre is 2,0. From 7,0 the distance is 5: one point of mass 2.
        assert_eq!(tree.push(9, (7.0, 0.0)), (5.0 * (2.0 / 25.0), 0.0));
        // From 6,0 it is 4, the size: each note by itself.
        assert_eq!(
            tree.push(9, (6.0, 0.0)).0,
            6.0 * (1.0 / 36.0) + 2.0 * (1.0 / 4.0)
        );
    }

    #[test]
    fn no_two_notes_cover_each_other() {
        for count in [2, 50, 600] {
            let places = layout(count, &[]);
            let closest = (0..count)
                .flat_map(|a| (a + 1..count).map(move |b| (a, b)))
                .map(|(a, b)| distance(places[a], places[b]))
                .fold(f32::INFINITY, f32::min);
            assert!(closest > 5.0, "{count} notes: {closest}");
        }
    }

    #[test]
    fn small_and_odd_libraries_have_a_layout() {
        assert!(layout(0, &[]).is_empty());
        assert_eq!(layout(1, &[]).len(), 1);
        let star: Vec<_> = (1..200).map(|i| (0, i)).collect();
        assert!(layout(200, &star)
            .iter()
            .all(|p| p.0.is_finite() && p.1.is_finite()));
    }

    #[test]
    fn the_tree_gives_the_push_of_every_note() {
        let places: Vec<Point> = (0..40)
            .map(|i| ((i * 37 % 101) as f32 * 9.0, (i * 53 % 97) as f32 * 9.0))
            .collect();
        let tree = Tree::new(&places);
        for (i, a) in places.iter().enumerate() {
            let exact = places.iter().enumerate().filter(|(j, _)| *j != i).fold(
                (0.0, 0.0),
                |sum: Point, (_, b)| {
                    let (dx, dy) = (a.0 - b.0, a.1 - b.1);
                    let square = (dx * dx + dy * dy).max(1.0);
                    (sum.0 + dx / square, sum.1 + dy / square)
                },
            );
            let near = tree.push(i, *a);
            assert!(distance(exact, near) < 0.02, "{i}: {exact:?} {near:?}");
        }
    }

    #[test]
    fn notes_on_one_place_do_not_split_for_ever() {
        let tree = Tree::new(&vec![(3.0, 3.0); 100]);
        assert_eq!(tree.squares[0].mass, 100.0);
    }
}
