'use strict';
// Bedwright design library categories. Order matters: the first category whose
// keywords match a design's name or tags wins. Kept in one file so the build script,
// the static SEO pages and the tests all agree.
const CATEGORIES = [
  { slug: 'states', name: 'US States', blurb: 'All 50 state outlines plus DC for cutting boards, home-state signs, coasters and ornaments.', kw: '' },
  { slug: 'holidays', name: 'Holidays & Seasons', blurb: 'Christmas, Halloween, Easter, birthdays and party designs for ornaments, signs and gifts.',
    kw: 'christmas xmas santa snowman snowflake gift present halloween pumpkin easter candy-cane ornament firework fireworks thanksgiving menorah hanukkah valentine reindeer wreath party balloon balloons birthday confetti jack-o-lantern holly mistletoe gingerbread sleigh shamrock clover-four' },
  { slug: 'games', name: 'Games, Cards & Dice', blurb: 'Dice, playing cards, chess pieces and game tokens for boards, boxes and coasters.',
    kw: 'dice die card cards chess poker spades clubs joker puzzle controller gamepad joystick domino meeple game games pawn rook bishop queen-crown checkers ace' },
  { slug: 'love', name: 'Love & Wedding', blurb: 'Hearts, rings and romantic line art for wedding signs, anniversary gifts and Valentine cards.',
    kw: 'heart hearts love wedding kiss cupid ring rings romance valentines couple engagement' },
  { slug: 'spooky', name: 'Skulls & Spooky', blurb: 'Skulls, ghosts, bats and grim silhouettes for Halloween decor, patches and tumblers.',
    kw: 'skull skulls ghost zombie coffin grave tombstone vampire witch spider-web death reaper crossbones haunted demon devil bones skeleton ghoul cauldron' },
  { slug: 'zodiac', name: 'Zodiac & Mystic', blurb: 'Zodiac signs, moon phases, tarot and mystic symbols for jewelry, boxes and wall art.',
    kw: 'zodiac aries taurus gemini cancer leo virgo libra scorpio sagittarius capricorn aquarius pisces astrology tarot crystal-ball rune runes mystic third-eye moon-phase ankh' },
  { slug: 'animals', name: 'Animals & Pets', blurb: 'Dogs, cats, birds, fish, farm and wild animal silhouettes for pet tags, signs and cookie cutters.',
    kw: 'dog dogs cat cats paw horse horses cow pig chicken rooster hen bird birds eagle owl fish shark whale dolphin octopus turtle tortoise frog snake lizard bee butterfly bug ant spider deer elk moose bear wolf fox rabbit bunny mouse rat lion tiger elephant giraffe monkey gorilla bat duck goose swan penguin parrot crab lobster shrimp snail squirrel raccoon hedgehog bison buffalo goat sheep ram camel kangaroo koala panda crow raven hawk falcon feather dinosaur velociraptor t-rex fossil mammoth hamster orangutan leopard beetle ladybug dragonfly mosquito scorpion seahorse jellyfish starfish hound puppy kitten bull ox boar hippo rhino crocodile alligator otter beaver badger skunk animal pet pets cattle donkey mule llama alpaca flamingo pelican stork seal walrus caterpillar worm hummingbird woodpecker toucan ostrich peacock dove pigeon sparrow' },
  { slug: 'nature', name: 'Nature & Garden', blurb: 'Trees, flowers, leaves and mountain scenes for cutting boards, coasters and wall signs.',
    kw: 'tree trees pine oak leaf leaves flower flowers rose tulip daisy sunflower lotus plant plants cactus mushroom mountain mountains forest acorn seed sprout grass wheat clover palm island wave waves river garden vine branch bonsai fern herb maple cherry-blossom blossom petal petals bamboo seedling volcano' },
  { slug: 'weather', name: 'Sun, Moon & Weather', blurb: 'Sun, moon, clouds, rain and lightning designs for kids rooms, clocks and signs.',
    kw: 'sun sunny sunrise sunset cloud clouds cloudy rain rainy storm lightning thunder wind windy tornado rainbow umbrella moon temperature thermometer snow fog haze hurricane weather' },
  { slug: 'food', name: 'Food & Kitchen', blurb: 'Fruit, coffee, baking and BBQ designs for cutting boards, aprons, menus and kitchen signs.',
    kw: 'food fruit apple banana cherry cherries grapes lemon orange pear peach strawberry watermelon pineapple carrot corn pepper chili tomato potato bread cheese pizza burger hamburger hotdog hot-dog taco sushi egg eggs meat steak ham bacon drumstick coffee tea cup mug wine beer cocktail bottle glass cake cupcake cookie donut doughnut ice-cream candy chocolate pie soup bowl fork spoon chef kitchen pan pot grill bbq cooking salt honey milk popcorn pretzel croissant noodles toast sandwich avocado broccoli onion garlic mushroom-food cutlery knife-fork baking whisk rolling-pin' },
  { slug: 'sports', name: 'Sports & Outdoors', blurb: 'Balls, trophies, camping and fishing designs for team gifts, medals and cabin signs.',
    kw: 'ball football soccer basketball baseball tennis golf hockey bowling volleyball rugby trophy medal sport sports run running skate skateboard ski surf surfing swim swimming fishing hiking tent camping campfire kayak canoe boxing dumbbell gym fitness racket whistle karate weightlifting podium cup-trophy fishing-hook hunting binoculars backpack climbing' },
  { slug: 'music', name: 'Music, Art & Photo', blurb: 'Guitars, music notes, paint palettes and cameras for studio signs and gifts for artists.',
    kw: 'music musical guitar piano drum drums violin trumpet saxophone flute microphone headphones note notes harp banjo ukulele speaker vinyl radio record art paint brush palette camera film theater theatre ballet dance easel photo photography video clapperboard' },
  { slug: 'vehicles', name: 'Vehicles & Travel', blurb: 'Cars, trucks, tractors, boats and planes for garage signs, keychains and kids rooms.',
    kw: 'car cars truck bus train tractor motorcycle motorbike bike bicycle scooter plane airplane aeroplane helicopter ship boat sailboat sailing anchor submarine jeep van taxi ambulance firetruck wheel tire road travel luggage suitcase steering engine fuel gas-station caravan camper trailer forklift excavator bulldozer crane' },
  { slug: 'space', name: 'Space & Science', blurb: 'Rockets, planets, atoms and lab gear for classroom signs, nightlights and science gifts.',
    kw: 'rocket planet planets saturn earth galaxy comet meteor astronaut alien ufo satellite telescope atom dna molecule microscope flask test-tube beaker magnet science lab chemistry constellation orbit space spaceship' },
  { slug: 'tools', name: 'Tools & Workshop', blurb: 'Hammers, wrenches, saws and gears for shop signs, tool wall labels and maker gifts.',
    kw: 'hammer wrench saw screwdriver drill shovel rake toolbox tool tools pliers nail screw nut gear gears cog cogs ruler tape-measure level anvil chisel ladder workshop paint-roller vise welding scissors sewing needle thread knitting yarn button spool spanner trowel hoe pickaxe crowbar' },
  { slug: 'home', name: 'Home & Signs', blurb: 'Houses, keys, lamps and laundry symbols for welcome signs, labels and housewarming gifts.',
    kw: 'home house cabin door key keys lock lamp bed chair sofa couch table bath bathtub shower toilet laundry washing wash dryer iron candle clock window fireplace broom bucket mailbox welcome frame basket bulb light lightbulb pillow armchair stool shelf vase teapot kettle hanger' },
  { slug: 'places', name: 'Buildings & Places', blurb: 'Castles, barns, lighthouses, map pins and landmarks for travel art and local signs.',
    kw: 'building buildings castle tower church temple bridge city factory barn lighthouse school hospital bank store shop pyramid map location pin globe world flag compass statue capitol landmark windmill mosque cathedral skyscraper stadium fort fortress' },
  { slug: 'clothing', name: 'Clothing & Jewelry', blurb: 'Hats, boots, shirts, necklaces and earrings for wearable cuts, patches and boutique signs.',
    kw: 'hat hats cap boot boots shoe shoes sneaker shirt t-shirt dress jacket coat belt hood hoodie necklace earrings earring bracelet glasses sunglasses sock socks glove gloves scarf tie bowtie bow-tie kimono sari bikini swimsuit shorts pants jeans skirt purse handbag lipstick high-heel heel sandal' },
  { slug: 'abstract', name: 'Abstract & Patterns', blurb: 'Abstract emblems, swirls, knots and tiles for coasters, box lids and background fills.',
    kw: 'abstract swirl swirls zigzag trefoil emblem knot spiral triskelion mandala ornament-pattern tile tiles pattern rosette quatrefoil vortex' },
  { slug: 'elements', name: 'Fire, Water & Energy', blurb: 'Flames, water drops, lightning and explosions for bold graphics, fire pit signs and decals.',
    kw: 'fire flame flames burning water drop droplet droplets ice frozen explosion blast lightning bolt energy beam splash steam smoke aura wave-water bubble bubbles' },
  { slug: 'weapons', name: 'Weapons & Armor', blurb: 'Swords, shields, helmets and archery silhouettes for plaques, patches and game props.',
    kw: 'sword swords dagger knife axe bow arrow arrows crossbow shield helmet armor armour spear mace warhammer gun pistol rifle revolver cannon bomb grenade bullet katana scythe trident whip flail gauntlet chainmail blade sabre saber rapier halberd lance musket shotgun archery quiver battle-axe' },
  { slug: 'fantasy', name: 'Fantasy & Game Art', blurb: 'Dragons, wizards, crowns, potions, monsters and treasure for tabletop gamers, signs and props.',
    kw: 'dragon unicorn wizard wand potion magic spell crown castle-tower knight elf dwarf orc goblin troll fairy mermaid griffin gryphon phoenix kraken treasure chest scroll crystal gem jewel throne king queen prince princess medieval viking ninja samurai pirate tentacle cyclops minotaur hydra centaur golem imp beholder' },
  { slug: 'people', name: 'People, Faces & Hands', blurb: 'Hands, faces, families and silhouettes of people for family signs, gifts and stickers.',
    kw: 'person people man woman baby child kid kids family hand hands fist thumb thumbs face smile smiley emoji mood head eye eyes foot feet footprint lips mustache moustache beard body muscle hug wave-hand gesture silhouette user mom dad' },
  { slug: 'health', name: 'Health & Body', blurb: 'Medical crosses, hearts, teeth and body icons for clinic signs and care gifts.',
    kw: 'health medical medicine pill stethoscope tooth teeth brain lungs bandage first-aid hospital virus vaccine heartbeat pulse dental doctor nurse wheelchair' },
  { slug: 'money', name: 'Money & Shop', blurb: 'Coins, dollar signs, tags and shopping icons for shop signs, price tags and piggy banks.',
    kw: 'money coin coins dollar currency cash wallet credit-card receipt price tag shopping cart bag business briefcase piggy-bank diamond bitcoin euro pound yen discount sale' },
  { slug: 'tech', name: 'Tech & Devices', blurb: 'Phones, robots, plugs and gadgets for desk signs, cable labels and tech gifts.',
    kw: 'phone mobile smartphone laptop computer tv television monitor keyboard printer robot wifi battery plug chip cpu headset drone router usb cable device devices bluetooth antenna circuit electric electricity socket power' },
  { slug: 'letters', name: 'Letters & Numbers', blurb: 'Single letters, numbers and monogram pieces for name signs, house numbers and initials.',
    kw: 'letter letters number numbers alphabet' },
  { slug: 'symbols', name: 'Symbols & Shapes', blurb: 'Stars, crosses, badges and simple shapes for monograms, frames and custom layouts.',
    kw: 'star stars circle square triangle hexagon pentagon octagon shape shapes cross infinity peace yin-yang check badge award ribbon crown-simple sparkle spiral knot celtic' }
];

// Tabler and Phosphor group their icons themselves; when no keyword hits we fall back on these.
const TABLER_FALLBACK = {
  Animals: 'animals', Nature: 'nature', Food: 'food', Weather: 'weather', Sport: 'sports', Games: 'games', Zodiac: 'zodiac',
  Vehicles: 'vehicles', Buildings: 'places', Shapes: 'symbols', Symbols: 'symbols', Badges: 'symbols', Mood: 'people',
  Gestures: 'people', Health: 'health', Letters: 'letters', Numbers: 'letters', Map: 'places', Media: 'music', Laundry: 'home',
  Currencies: 'money', Gender: 'symbols', 'E-commerce': 'money', Devices: 'tech', Electrical: 'tech', Photography: 'music'
};
const PHOSPHOR_FALLBACK = {
  NATURE: 'nature', WEATHER: 'weather', HEALTH: 'health', PEOPLE: 'people', GAMES: 'games', FINANCE: 'money', COMMERCE: 'money',
  MAP: 'places', MEDIA: 'music', OBJECTS: 'home', DESIGN: 'symbols'
};
const FLUENT_FALLBACK = {
  'Activities': 'sports', 'Animals & Nature': 'animals', 'Food & Drink': 'food', 'Objects': 'home', 'People & Body': 'people',
  'Smileys & Emotion': 'people', 'Symbols': 'symbols', 'Travel & Places': 'places'
};

// Designs the library opens with: popular maker subjects first, then everything else mixed.
const FEATURED = ['al-alabama', 'deer', 'paw', 'paw-print', 'heart', 'pine-tree', 'rose', 'skull', 'dragon-head', 'sun', 'moon', 'mountains', 'anchor', 'tractor',
  'fish', 'bear-head', 'wolf-head', 'eagle-emblem', 'owl', 'butterfly', 'snowflake-1', 'pumpkin', 'compass', 'crown', 'cat', 'dog', 'horse-head', 'coffee', 'guitar',
  'american-football', 'cross', 'tree', 'leaf', 'flower', 'bee', 'cactus', 'rooster', 'pig', 'cow', 'campfire', 'tent', 'bicycle', 'truck', 'house', 'key', 'diamond-ring',
  'chef-hat', 'cupcake', 'pizza', 'beer', 'wine', 'football', 'basketball', 'baseball', 'fishing-hook', 'hammer', 'wrench', 'saw', 'gear', 'rocket', 'planet', 'unicorn',
  'castle', 'sword', 'shield', 'crossed-swords', 'mermaid', 'mushroom', 'feather', 'music-note', 'camera', 'palette'];

module.exports = { FEATURED, CATEGORIES, TABLER_FALLBACK, PHOSPHOR_FALLBACK, FLUENT_FALLBACK };
