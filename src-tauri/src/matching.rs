//! Decides whether a Spotify song and a clip or library song are the same recording.
//! Knows nothing about the database or the network.

use serde::{Deserialize, Serialize};
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

/// The limits, from `matching.json` in the app's data folder.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Config {
    /// From this score up, two songs are the same without asking.
    pub accept: f64,
    /// From this score up, the user is asked. Below it, they are different songs.
    pub review: f64,
    /// How much each part counts. Only their proportions matter.
    pub title: f64,
    pub artist: f64,
    pub duration: f64,
    /// Lengths this close, in seconds, count as equal.
    pub same_seconds: f64,
    /// Lengths this far apart, in seconds, count as unrelated.
    pub far_seconds: f64,
    /// A clip from neither the artist nor an official release has to be this close in length to be
    /// chosen without asking. Covers rarely are.
    pub unofficial_seconds: f64,
}

impl Default for Config {
    fn default() -> Self {
        Self { accept: 0.85, review: 0.55, title: 0.5, artist: 0.3, duration: 0.2, same_seconds: 3.0, far_seconds: 40.0, unofficial_seconds: 6.0 }
    }
}

impl Config {
    pub fn is_usable(&self) -> bool {
        let parts = [self.title, self.artist, self.duration];
        (0.0..=1.0).contains(&self.review)
            && (self.review..=1.0).contains(&self.accept)
            && parts.iter().all(|p| *p >= 0.0)
            && self.title > 0.0
            && self.same_seconds >= 0.0
            && self.far_seconds > self.same_seconds
            && self.unofficial_seconds >= 0.0
    }
}

/// Scales the score of another version: it can still be offered, but never accepted.
const DIFFERENT_VERSION: f64 = 0.5;
/// Titles less alike than this belong to different songs, whoever sings them.
const TITLE_GATE: f64 = 0.5;
/// For a part of the comparison one side says nothing about.
const UNKNOWN: f64 = 0.4;
const UNKNOWN_DURATION: f64 = 0.6;

fn is_thai_mark(c: char) -> bool {
    matches!(c, '\u{0E31}' | '\u{0E34}'..='\u{0E3A}' | '\u{0E47}'..='\u{0E4E}')
}

/// Lower-cases, drops Latin accents and gives stacked Thai vowels and tone marks one order.
fn fold(text: &str) -> String {
    let mut out: Vec<char> = Vec::with_capacity(text.len());
    let mut marks = 0;
    for c in text.nfkd().filter(|c| !matches!(c, '\u{0300}'..='\u{036F}' | '\'' | '’' | '‘' | '\u{200B}'..='\u{200F}')).flat_map(char::to_lowercase) {
        out.push(c);
        if is_thai_mark(c) {
            marks += 1;
            let from = out.len() - marks;
            out[from..].sort_unstable();
        } else {
            marks = 0;
        }
    }
    out.into_iter().collect()
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || (is_thai_mark(c))
}

/// Folded words with single spaces between them.
fn words(text: &str) -> String {
    let folded = fold(text).replace('&', " and ");
    folded.split(|c| !is_word(c)).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

/// Whether `phrase` occurs as whole words. Thai is written without spaces, so there any place will do.
fn has(text: &str, phrase: &str) -> bool {
    if phrase.is_empty() {
        return false;
    }
    if phrase.chars().any(|c| ('\u{0E00}'..='\u{0E7F}').contains(&c)) {
        return text.contains(phrase);
    }
    format!(" {text} ").contains(&format!(" {phrase} "))
}

/// Says nothing about which song or version it is.
const NOISE: &[&str] = &[
    "official", "music", "video", "videos", "mv", "m v", "audio", "lyric", "lyrics", "visualizer", "visualiser", "hd", "hq", "4k", "1080p", "720p", "full",
    "remaster", "remastered", "mono", "stereo", "version", "single", "album", "original", "radio", "edit", "explicit", "clean", "deluxe", "bonus",
    "track", "teaser", "ost", "soundtrack", "from", "the", "motion", "picture", "theme", "feat", "ft", "featuring", "with", "prod", "by",
    "เนื้อเพลง", "เพลง", "ประกอบละคร", "ประกอบซีรีส์", "ประกอบภาพยนตร์", "อย่างเป็นทางการ", "ละคร", "ซีรีส์",
];

/// Versions that are other recordings than the original.
const VERSIONS: [&[&str]; 6] = [
    &["live", "concert", "fancam", "highlight", "i can see your voice", "แสดงสด", "บันทึกสด", "คอนเสิร์ต", "แฟนแคม", "ไฮไลท์"],
    &["cover", "covered", "covers", "original by", "originally by", "คัฟเวอร์", "โคฟเวอร์"],
    &["remix", "rmx", "mashup", "bootleg", "รีมิกซ์"],
    &["karaoke", "instrumental", "backing track", "off vocal", "tutorial", "คาราโอเกะ", "โน้ตกลอง", "คอร์ดกีตาร์"],
    &["sped up", "speed up", "spedup", "nightcore", "slowed", "slowed down", "สปีดอัพ"],
    &["acoustic", "unplugged", "demo", "piano version", "อะคูสติก"],
];

type Versions = [bool; VERSIONS.len()];

/// Which versions `text` names. Words of the song's own name do not count: "Live Forever" is not a concert.
fn versions(text: &str, own_name: &str) -> Versions {
    static NAMES: LazyLock<[Vec<String>; VERSIONS.len()]> = LazyLock::new(|| VERSIONS.map(|names| names.iter().map(|n| words(n)).collect()));
    NAMES.each_ref().map(|names| names.iter().any(|n| has(text, n) && !has(own_name, n)))
}

/// Splits "Artist - Title (Official Video) | Channel" where people put separators.
fn parts(title: &str) -> Vec<String> {
    let title = title.replace(['–', '—', '―'], "-");
    let mut parts = vec![String::new()];
    let chars: Vec<char> = title.chars().collect();
    for (i, &c) in chars.iter().enumerate() {
        // A hyphen inside a word, as in "Anti-Hero", separates nothing.
        let hyphen = c == '-' && (i == 0 || chars[i - 1].is_whitespace() || chars.get(i + 1).is_none_or(|c| c.is_whitespace()));
        if hyphen || "|()[]{}【】「」『』《》:/\"“”•~".contains(c) {
            parts.push(String::new());
        } else {
            parts.last_mut().unwrap().push(c);
        }
    }
    parts.iter().map(|p| words(p)).filter(|p| !p.is_empty()).collect()
}

/// Removes everything from "feat." on.
fn without_guests(part: &str) -> String {
    let all: Vec<&str> = part.split(' ').collect();
    let end = all.iter().position(|w| matches!(*w, "feat" | "ft" | "featuring")).unwrap_or(all.len());
    all[..end].join(" ")
}

fn without_noise(part: &str) -> String {
    static WORDS: LazyLock<Vec<String>> = LazyLock::new(|| NOISE.iter().map(|n| words(n)).collect());
    let mut text = part.to_owned();
    for noise in WORDS.iter() {
        if noise.is_ascii() {
            while has(&text, noise) {
                text = format!(" {text} ").replacen(&format!(" {noise} "), " ", 1).trim().to_owned();
            }
        } else {
            text = text.replace(noise.as_str(), " ");
        }
    }
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Pairs of neighbouring letters, sorted. Spaces are left out because Thai puts them anywhere.
fn pairs(text: &str) -> Vec<(char, char)> {
    let letters: Vec<char> = text.chars().filter(|c| *c != ' ').collect();
    let mut pairs: Vec<_> = match letters[..] {
        [] => vec![],
        [only] => vec![(only, ' ')],
        _ => letters.windows(2).map(|w| (w[0], w[1])).collect(),
    };
    pairs.sort_unstable();
    pairs
}

/// How many of two sorted lists are in both.
fn shared(a: &[(char, char)], b: &[(char, char)]) -> usize {
    let (mut i, mut j, mut shared) = (0, 0, 0);
    while i < a.len() && j < b.len() {
        match a[i].cmp(&b[j]) {
            std::cmp::Ordering::Less => i += 1,
            std::cmp::Ordering::Greater => j += 1,
            std::cmp::Ordering::Equal => {
                shared += 1;
                i += 1;
                j += 1;
            }
        }
    }
    shared
}

/// Dice similarity: 1 for equal text, 0 for nothing in common.
fn alike(a: &[(char, char)], b: &[(char, char)]) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    2.0 * shared(a, b) as f64 / (a.len() + b.len()) as f64
}

/// A song as Spotify names it, prepared for comparing.
pub struct Song {
    name: String,
    /// Its name and artists. A version named in here is not a version: "Highlight" is also a band.
    own: String,
    /// The name's letters, and how sure we are that it is the whole name.
    names: Vec<(Vec<(char, char)>, f64)>,
    artists: Vec<Artist>,
    versions: Versions,
    duration_ms: Option<i64>,
}

/// What channels add to an artist's name.
const CHANNEL_ENDS: [&str; 5] = ["topic", "vevo", "official", "channel", "music"];

struct Artist {
    words: String,
    joined: String,
    pairs: Vec<(char, char)>,
}

impl Song {
    pub fn new(title: &str, artist: &str, duration_ms: Option<i64>) -> Self {
        let parts = parts(title);
        let main = parts.first().map(|p| without_guests(p)).unwrap_or_default();
        let rest = parts.get(1..).unwrap_or_default().join(" ");
        let own = words(&format!("{main} {artist}"));
        let versions = versions(&rest, &own);
        // "Song - Remastered 2011" is "Song", but "Song - Part Two" may not be.
        let extra = without_noise(&without_guests(&rest));
        let extra = extra.split(' ').filter(|w| !w.is_empty() && !w.chars().all(|c| c.is_ascii_digit())).count();
        let guests_only = parts.get(1).is_some_and(|p| matches!(p.split(' ').next(), Some("feat" | "ft" | "featuring" | "with")));
        let sure = if extra == 0 || guests_only || versions.contains(&true) { 1.0 } else { 0.85 };
        let mut names = vec![(pairs(&main), sure)];
        if !rest.is_empty() {
            names.push((pairs(&without_guests(&words(title))), 1.0));
        }
        Self { name: main, own, names, artists: artists(artist), versions, duration_ms }
    }

    /// Reads a video's title, which often names the artist too: "Artist - Song (Official Video)".
    pub fn from_video(title: &str, channel: &str, duration_ms: Option<i64>) -> Self {
        let clip = Clip::new(title, channel, duration_ms);
        let telling: Vec<String> = clip
            .parts
            .iter()
            .filter(|p| !versions(p, "").contains(&true))
            .map(|p| without_noise(&without_guests(p)))
            .filter(|p| !p.chars().all(|c| c.is_ascii_digit() || c == ' '))
            .collect();
        let mut channel = clip.channel.as_str();
        while let Some((rest, _)) = channel.rsplit_once(' ').filter(|(_, last)| CHANNEL_ENDS.contains(last)) {
            channel = rest;
        }
        let channel = channel.to_owned();
        let others: Vec<&String> = telling.iter().filter(|p| p.replace(' ', "") != clip.joined_channel).collect();
        let (name, artist) = match others[..] {
            [] => (telling.first().unwrap_or(&clip.text).clone(), channel),
            [first, second, ..] if others.len() == telling.len() => (second.clone(), format!("{first};{channel}")),
            [first, ..] => (first.clone(), channel),
        };
        let own = words(&format!("{name} {artist}"));
        Self { names: vec![(pairs(&name), 1.0)], artists: artists(&artist), versions: versions(&clip.text, &own), own, name, duration_ms }
    }

    /// The same for every spelling of one recording, so a song in two files or lists is found again.
    pub fn key(title: &str, artist: &str) -> String {
        let first = artist.split([';', ',']).next().unwrap_or_default();
        format!("{}|{}", words(title), words(first))
    }
}

fn artists(names: &str) -> Vec<Artist> {
    let mut artists: Vec<Artist> = names
        .split([';', ','])
        .chain(std::iter::once(names))
        .map(words)
        .filter(|w| !w.is_empty())
        .map(|words| Artist { joined: words.replace(' ', ""), pairs: pairs(&words), words })
        .collect();
    artists.dedup_by(|a, b| a.words == b.words);
    artists
}

/// A clip or a library song, prepared for comparing.
pub struct Clip {
    text: String,
    pairs: Vec<(char, char)>,
    parts: Vec<String>,
    channel: String,
    channel_pairs: Vec<(char, char)>,
    joined_channel: String,
    duration_ms: Option<i64>,
}

impl Clip {
    pub fn new(title: &str, channel: &str, duration_ms: Option<i64>) -> Self {
        let channel = words(channel);
        let joined = channel.replace(' ', "");
        let joined = CHANNEL_ENDS.iter().fold(joined, |name, end| match name.strip_suffix(end) {
            Some(rest) if !rest.is_empty() => rest.to_owned(),
            _ => name,
        });
        let parts = parts(title);
        let text = parts.join(" ");
        Self { pairs: pairs(&text), text, parts, channel_pairs: pairs(&joined), joined_channel: joined, channel, duration_ms }
    }
}

fn artist_score(song: &Song, clip: &Clip) -> f64 {
    if song.artists.is_empty() || (clip.channel.is_empty() && clip.parts.len() < 2) {
        return UNKNOWN;
    }
    let of = |artist: &Artist| {
        let named = has(&clip.text, &artist.words) || has(&clip.channel, &artist.words) || artist.joined == clip.joined_channel;
        if named { 1.0 } else { alike(&artist.pairs, &clip.channel_pairs) * 0.9 }
    };
    let main = of(&song.artists[0]);
    // A guest alone says less than the main artist.
    song.artists[1..].iter().map(|a| of(a) * 0.8).fold(main, f64::max)
}

fn title_score(song: &Song, clip: &Clip) -> f64 {
    let strip_artists = |text: &str| {
        let mut text = text.to_owned();
        // Artists named like the song stay, or "Bad" by "Bad" would vanish.
        for artist in song.artists.iter().filter(|a| a.words != song.name && !has(&song.name, &a.words)) {
            if artist.words.is_ascii() {
                text = format!(" {text} ").replace(&format!(" {} ", artist.words), " ").trim().to_owned();
            } else {
                text = text.replace(&artist.words, " ").trim().to_owned();
            }
        }
        text
    };
    let mut best: f64 = 0.0;
    let mut try_text = |text: &str| {
        for candidate in [without_guests(text), without_noise(&strip_artists(&without_guests(text)))] {
            let letters = pairs(&candidate);
            for (name, sure) in &song.names {
                best = best.max(alike(name, &letters) * sure);
            }
        }
    };
    clip.parts.iter().for_each(|part| try_text(part));
    if clip.parts.len() > 1 {
        try_text(&clip.text);
    }
    best
}

fn duration_score(song: &Song, clip: &Clip, config: &Config) -> f64 {
    let (Some(a), Some(b)) = (song.duration_ms, clip.duration_ms) else { return UNKNOWN_DURATION };
    let apart = (a - b).abs() as f64 / 1000.0;
    (1.0 - (apart - config.same_seconds) / (config.far_seconds - config.same_seconds)).clamp(0.0, 1.0)
}

pub fn same_version(song: &Song, clip: &Clip) -> bool {
    versions(&clip.text, &song.own) == song.versions
}

/// How likely both are the same recording, from 0 to 1.
pub fn score(song: &Song, clip: &Clip, config: &Config) -> f64 {
    // Too little in common for any part of the title to pass the gate. Spares a big library the slow comparison.
    let name = &song.names[0].0;
    if shared(name, &clip.pairs) * 3 < name.len() {
        return 0.0;
    }
    let title = title_score(song, clip);
    if title < TITLE_GATE {
        return 0.0;
    }
    let total = config.title + config.artist + config.duration;
    let score = (title * config.title + artist_score(song, clip) * config.artist + duration_score(song, clip, config) * config.duration) / total;
    if same_version(song, clip) { score } else { score * DIFFERENT_VERSION }
}

/// Rates a YouTube clip for a song like [`score`], but among those good enough to accept, the artist's own
/// channel comes first, then official releases, then everyone else.
pub fn rate(song: &Song, clip: &Clip, config: &Config) -> f64 {
    let score = score(song, clip, config);
    if score < config.accept {
        return score;
    }
    let by_artist = song.artists.iter().any(|a| has(&clip.channel, &a.words) || a.joined == clip.joined_channel);
    let official = has(&clip.text, "official") || has(&clip.text, "อย่างเป็นทางการ");
    let place = if by_artist { 2.0 } else if official { 1.0 } else { 0.0 };
    if !by_artist && !official {
        if versions(&clip.channel, &song.own) != Versions::default() {
            return score * DIFFERENT_VERSION;
        }
        let apart = song.duration_ms.zip(clip.duration_ms).map_or(0.0, |(a, b)| (a - b).abs() as f64 / 1000.0);
        if apart > config.unofficial_seconds {
            return config.accept - 0.01;
        }
    }
    let room = 1.0 - config.accept;
    let within = if room > 0.0 { (score - config.accept) / room } else { 0.0 };
    config.accept + room * (place + within) / 3.0
}

/// What to type into YouTube's search box.
pub fn query(title: &str, artist: &str) -> String {
    let first = artist.split(';').next().unwrap_or_default().trim();
    format!("{first} {title}").trim().to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const LENGTH: Option<i64> = Some(200_000);

    fn between(song: (&str, &str), clip: (&str, &str)) -> f64 {
        score(&Song::new(song.0, song.1, LENGTH), &Clip::new(clip.0, clip.1, LENGTH), &Config::default())
    }
    #[track_caller]
    fn same(song: (&str, &str), clip: (&str, &str)) {
        let score = between(song, clip);
        assert!(score >= Config::default().accept, "{song:?} {clip:?}: {score}");
    }
    #[track_caller]
    fn unsure(song: (&str, &str), clip: (&str, &str)) {
        let (score, c) = (between(song, clip), Config::default());
        assert!(score < c.accept && score >= c.review, "{song:?} {clip:?}: {score}");
    }
    #[track_caller]
    fn different(song: (&str, &str), clip: (&str, &str)) {
        let score = between(song, clip);
        assert!(score < Config::default().review, "{song:?} {clip:?}: {score}");
    }

    #[test]
    fn finds_songs_through_the_ways_clips_are_named() {
        same(("Yellow", "Coldplay"), ("Coldplay - Yellow (Official Video)", "Coldplay"));
        same(("Yellow", "Coldplay"), ("Yellow", "Coldplay - Topic"));
        same(("Blank Space", "Taylor Swift"), ("Taylor Swift - Blank Space", "TaylorSwiftVEVO"));
        same(("Anti-Hero", "Taylor Swift"), ("Taylor Swift - Anti-Hero (Official Music Video)", "Taylor Swift"));
        same(("Déjà Vu", "Beyoncé;JAY-Z"), ("Beyonce - Deja Vu (Official Video) ft. JAY-Z", "beyonceVEVO"));
        same(("Bohemian Rhapsody - Remastered 2011", "Queen"), ("Queen – Bohemian Rhapsody (Official Video Remastered)", "Queen Official"));
        same(("Stay (with Justin Bieber)", "The Kid LAROI, Justin Bieber"), ("The Kid LAROI, Justin Bieber - STAY (Official Video)", "TheKidLAROIVEVO"));
        same(("EARFQUAKE", "Tyler, The Creator"), ("EARFQUAKE", "Tyler, The Creator"));
    }

    #[test]
    fn finds_thai_songs() {
        same(("ลมเปลี่ยนทิศ", "Big Ass"), ("ลมเปลี่ยนทิศ - BIG ASS 【OFFICIAL MV】", "genierock"));
        same(("ซ่อนกลิ่น", "Palmy"), ("PALMY - ซ่อนกลิ่น [Official MV]", "PALMY Official"));
        same(("ฝนตกไหม", "Three Man Down"), ("ฝนตกไหม - Three Man Down |Official MV|", "GeneLab"));
        same(("น้ำตา", "วงทดสอบ"), ("เพลง นํ้าตา - วงทดสอบ (เนื้อเพลง)", "ค่ายทดสอบ"));
        different(("ฝน", "วงทดสอบ"), ("ฝนตกไหม - วงทดสอบ", "วงทดสอบ"));
        unsure(("ฝนตกไหม", "ทรีแมนดาวน์"), ("ฝนตกไหม - Three Man Down |Official MV|", "GeneLab"));
    }

    #[test]
    fn other_versions_are_other_songs() {
        let song = ("Yellow", "Coldplay");
        for clip in ["Coldplay - Yellow (Live in Buenos Aires)", "Yellow - Coldplay (Cover)", "Coldplay - Yellow (Tiësto Remix)", "Coldplay - Yellow (Karaoke Version)",
            "Coldplay - Yellow (sped up)", "Coldplay - Yellow คาราโอเกะ", "Coldplay - Yellow [บันทึกการแสดงสด]"] {
            different(song, (clip, "Coldplay"));
        }
        same(("Yellow - Live in Buenos Aires", "Coldplay"), ("Coldplay - Yellow (Live in Buenos Aires)", "Coldplay"));
        different(("Yellow - Live in Buenos Aires", "Coldplay"), ("Coldplay - Yellow (Official Video)", "Coldplay"));
        same(("Ignition (Remix)", "R. Kelly"), ("R. Kelly - Ignition (Remix)", "RKellyVEVO"));
        same(("Live Forever", "Oasis"), ("Oasis - Live Forever (Official Video)", "Oasis"));
    }

    #[test]
    fn the_artists_own_clip_comes_before_uploads_by_others() {
        let c = Config::default();
        let rate = |song: (&str, &str), clip: (&str, &str), ms| rate(&Song::new(song.0, song.1, LENGTH), &Clip::new(clip.0, clip.1, Some(ms)), &c);
        let song = ("โต๊ะริม", "NONT TANONT");
        let topic = rate(song, ("โต๊ะริม", "nont tanont - Topic"), 212_000);
        let label = rate(song, ("โต๊ะริม - NONT TANONT [Official MV]", "LOVEiS"), 200_000);
        let fan = rate(song, ("โต๊ะริม - NONT TANONT (เนื้อเพลง)", "Meyou Studio"), 200_000);
        assert!(topic > label && label > fan && fan >= c.accept, "{topic} {label} {fan}");
        let unlike = rate(song, ("โต๊ะริม - NONT TANONT", "ใครสักคน"), 212_000);
        assert!((c.review..c.accept).contains(&unlike), "{unlike}");

        for (song, clip) in [
            (("สลักจิต", "Pop Pongkool;Da Endorphine"), ("【Fourth】สลักจิต (Original by Pop Pongkool Feat. Da Endorphine) - (Color Coded Lyrics)", "Mewonee")),
            (("เผลอไป", "Tattoo Colour"), ("เผลอไป - TATTOO COLOUR | โน้ตกลอง", "Drum Machine Studio")),
            (("ดูดี", "Polycat"), ("ดูดี : Polycat | Highlight | 4 โพดำ | 14 พ.ย. 61 | one31", "ช่อง one31")),
            (("ลาก่อน", "YourMOOD"), ("YourMOOD - ลาก่อน", "WHOOP Live")),
            (("Yellow", "Coldplay"), ("Coldplay - Yellow", "Best Covers")),
        ] {
            assert!(rate(song, clip, 200_000) < c.review, "{clip:?}: {}", rate(song, clip, 200_000));
        }
        assert!(rate(("Not The End", "Highlight"), ("Highlight - NOT THE END (Official Video)", "HIGHLIGHT"), 200_000) >= c.accept);
        assert!(rate(("กลิ่นดอกไม้", "Newery"), ("กลิ่นดอกไม้ - Newery [Official Audio]", "LiVE HiGH"), 200_000) >= c.accept);
    }

    #[test]
    fn unclear_songs_go_to_the_user() {
        let song = Song::new("Yellow", "Coldplay", LENGTH);
        let c = Config::default();
        let long = score(&song, &Clip::new("Coldplay - Yellow", "Coldplay", Some(260_000)), &c);
        assert!((c.review..c.accept).contains(&long), "{long}");
        let anonymous = score(&Song::new("Yellow", "", LENGTH), &Clip::new("Coldplay - Yellow", "Coldplay", LENGTH), &c);
        assert!((c.review..c.accept).contains(&anonymous), "{anonymous}");
        different(("Yellow", "Coldplay"), ("Yellow Submarine", "The Beatles"));
        different(("Love", "Lana Del Rey"), ("Taylor Swift - Love Story", "Taylor Swift"));
        different(("Clocks", "Coldplay"), ("Coldplay - Yellow (Official Video)", "Coldplay"));
    }

    #[test]
    fn an_unknown_length_does_not_stop_an_exact_match() {
        let score = score(&Song::new("Yellow", "Coldplay", None), &Clip::new("Coldplay - Yellow", "Coldplay", LENGTH), &Config::default());
        assert!(score >= Config::default().accept, "{score}");
    }

    #[test]
    fn a_big_library_is_compared_quickly() {
        let clips: Vec<Clip> = (0..3000).map(|i| Clip::new(&format!("ศิลปิน {i} - เพลงที่ {} song {i} (Official MV)", i * 7), "ค่ายเพลง", LENGTH)).collect();
        let songs: Vec<Song> = (0..100).map(|i| Song::new(&format!("Something Else {i}"), "Someone", LENGTH)).collect();
        let started = std::time::Instant::now();
        let best = songs.iter().flat_map(|s| clips.iter().map(|c| score(s, c, &Config::default()))).fold(0.0, f64::max);
        assert!(best < Config::default().review);
        assert!(started.elapsed().as_secs() < 10, "{:?}", started.elapsed());
    }

    #[test]
    fn keys_ignore_spelling_but_not_versions() {
        assert_eq!(Song::key("Déjà Vu", "Beyoncé;JAY-Z"), Song::key("deja vu", "Beyonce"));
        assert_ne!(Song::key("Yellow", "Coldplay"), Song::key("Yellow - Live", "Coldplay"));
    }

    #[test]
    fn only_sensible_limits_are_usable() {
        assert!(Config::default().is_usable());
        assert!(!Config { accept: 0.4, ..Config::default() }.is_usable());
        assert!(!Config { far_seconds: 1.0, ..Config::default() }.is_usable());
        assert!(serde_json::from_str::<Config>(r#"{"acept":0.9}"#).is_err());
    }

    #[test]
    fn two_videos_of_one_song_are_the_same_and_others_by_the_artist_are_not() {
        let between = |a: (&str, &str), b: (&str, &str)| score(&Song::from_video(a.0, a.1, LENGTH), &Clip::new(b.0, b.1, LENGTH), &Config::default());
        let mv = ("วงทดสอบ - ฝนทดสอบ [Official MV]", "ค่ายเพลง");
        let accept = Config::default().accept;
        for clip in [("ฝนทดสอบ (Lyric Video)", "วงทดสอบ"), ("วงทดสอบ - ฝนทดสอบ | Audio", "ค่ายเพลง"), ("ฝนทดสอบ - วงทดสอบ「Official Audio」", "ค่ายเพลง"), ("ฝนทดสอบ", "วงทดสอบ - Topic")] {
            assert!(between(mv, clip) >= accept, "{clip:?}: {}", between(mv, clip));
            assert!(between(clip, mv) >= accept || clip.0.starts_with("ฝนทดสอบ - "), "{clip:?} turned round: {}", between(clip, mv));
        }
        for clip in [("วงทดสอบ - ลมหนาว [Official MV]", "ค่ายเพลง"), ("ลมหนาว", "วงทดสอบ"), ("วงทดสอบ - ฝนทดสอบ (Live)", "ค่ายเพลง"), ("ฝนทดสอบ (Cover)", "ใครสักคน")] {
            assert!(between(mv, clip) < accept && between(clip, mv) < accept, "{clip:?}: {} {}", between(mv, clip), between(clip, mv));
        }
        let live = ("The Testers - Test Song (Live)", "The Testers");
        assert!(between(live, ("Test Song Live", "The Testers")) >= accept);
        assert!(between(live, ("The Testers - Other Tune (Live)", "The Testers")) < accept);
    }
}
