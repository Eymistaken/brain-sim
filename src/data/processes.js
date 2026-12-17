// Educational, simplified pathways. Endpoints: "node" or "node:L|R" (anatomy node, optionally
// sided) or a port (organ outside the model). Each stage lists glowing structures and signal
// chains that pulses travel along in order. Timings are illustrative, not physiological.

export const PORTS = {
  eyeL: { label: 'Sol göz', at: [33, -40, 50] },
  eyeR: { label: 'Sağ göz', at: [-33, -40, 50] },
  chiasm: { label: 'Optik kiazma', at: null }, // derived from the pituitary
  earL: { label: 'Sol kulak', at: [64, -34, -18] },
  earR: { label: 'Sağ kulak', at: [-64, -34, -18] },
  handR: { label: 'Sağ el', at: [-78, -128, 30] },
  armR: { label: 'Sağ kol kasları', at: [-70, -112, 6] },
  legs: { label: 'Gövde ve bacak kasları', at: [0, -150, -10] },
  face: { label: 'Dudak, dil ve gırtlak', at: [0, -62, 62] },
  lungs: { label: 'Diyafram ve akciğerler', at: [0, -152, 22] },
  chemo: { label: 'Kan CO₂ / O₂ algılayıcıları', at: [-26, -96, 28] },
  innerEar: { label: 'İç kulak (denge organı)', at: [-48, -42, -22] },
  body: { label: 'Kas ve eklem algılayıcıları', at: [10, -150, -36] },
  sinus: { label: 'Üst sagital sinüs', at: [0, 82, -10] },
};

export const PROCESSES = [
  {
    id: 'see', name: 'Bir nesneyi görme', short: 'Görme',
    summary: 'Sağ görme alanındaki bir elmanın görüntüsü retinadan birincil görme korteksine, oradan "ne" ve "nerede" akımlarına ayrılır.',
    stages: [
      { title: 'Işık retinada sinyale dönüşür', text: 'Elmadan yansıyan ışık iki gözün retinasına düşer. Fotoreseptörler ışığı elektrik sinyaline çevirir; ganglion hücrelerinin aksonları optik siniri oluşturur.', active: [], chains: [['eyeL', 'chiasm'], ['eyeR', 'chiasm']], d: 4 },
      { title: 'Optik kiazmada yarı çaprazlaşma', text: 'Her iki gözün burun tarafı lifleri kiazmada karşıya geçer. Böylece sağ görme alanına ait bütün bilgi sol optik yola toplanır.', active: [], chains: [['chiasm', 'lgn:L']], d: 4 },
      { title: 'Talamusta aktarım (LGN)', text: 'Sol yan dizsi cisim (LGN) bilgiyi katmanlara ayırır ve dikkatle ayarlanmış olarak optik radyasyona gönderir.', active: ['lgn:L', 'thalamus:L'], chains: [['lgn:L', 'pericalcarine:L']], d: 4 },
      { title: 'Birincil görme korteksi (V1)', text: 'Sol V1 elmanın kenarlarını, yönlerini ve kontrastını çıkarır. Görüntü korteks üzerinde haritalanmıştır.', active: ['pericalcarine:L', 'cuneus:L', 'lingual:L'], chains: [['pericalcarine:L', 'lateraloccipital:L']], d: 4.5 },
      { title: '"Ne" akımı: tanıma', text: 'Ventral akım alt temporal loba ilerler: renk, biçim ve doku birleşir ve nesne "elma" olarak tanınır.', active: ['lateraloccipital:L', 'fusiform:L', 'inferiortemporal:L'], chains: [['lateraloccipital:L', 'fusiform:L', 'inferiortemporal:L']], d: 4.5 },
      { title: '"Nerede" akımı: konum', text: 'Dorsal akım parietal loba gider: elmanın uzaydaki yeri ve hareketi hesaplanır. İki akım frontal lobda birleşir.', active: ['superiorparietal:L', 'inferiorparietal:L', 'rostralmiddlefrontal:L'], chains: [['lateraloccipital:L', 'superiorparietal:L', 'caudalmiddlefrontal:L'], ['inferiortemporal:L', 'rostralmiddlefrontal:L']], d: 5 },
    ],
  },
  {
    id: 'reach', name: 'Görüp uzanma', short: 'Uzanma', featured: true,
    summary: 'Masadaki bir bardağı görüp ona uzanırken: görsel işleme → hareket planı → kaslara komut → duyusal geri bildirimle düzeltme.',
    stages: [
      { title: 'Bardağı görmek', text: 'Görüntü gözlerden LGN üzerinden sol birincil görme korteksine ulaşır (bardak sağ görme alanında).', active: ['pericalcarine:L', 'lgn:L'], chains: [['eyeL', 'chiasm', 'lgn:L', 'pericalcarine:L'], ['eyeR', 'chiasm']], d: 4 },
      { title: 'Konumu hesaplamak', text: 'Dorsal akım bardağın gözünüze göre yerini parietal lobda elinize göre bir yere çevirir.', active: ['lateraloccipital:L', 'superiorparietal:L'], chains: [['pericalcarine:L', 'lateraloccipital:L', 'superiorparietal:L']], d: 4 },
      { title: 'Hareketi planlamak', text: 'Premotor korteks ve ek motor alan uzanma ve kavrama planını hazırlar. Bazal çekirdekler bu planı "başlat" diye seçer.', active: ['caudalmiddlefrontal:L', 'superiorfrontal:L', 'putamen:L', 'pallidum:L', 'thalamus:L'], chains: [['superiorparietal:L', 'caudalmiddlefrontal:L'], ['caudalmiddlefrontal:L', 'putamen:L', 'pallidum:L', 'thalamus:L', 'precentral:L']], d: 5 },
      { title: 'Komut kaslara iner', text: 'Sol motor korteksin el bölgesindeki piramidal nöronlar ateşlenir. Sinyal iç kapsül, orta beyin ve ponstan geçer, omurilik soğanında karşıya geçer ve omurilikten sağ kol kaslarına ulaşır.', active: ['precentral:L', 'midbrain', 'pons', 'medulla', 'spinalcord'], chains: [['precentral:L', 'midbrain', 'pons', 'medulla', 'spinalcord', 'armR', 'handR']], d: 5 },
      { title: 'Beyincik kopyayı alır', text: 'Komutun bir kopyası pons üzerinden beyinciğe gider. Beyincik elin nereye varacağını önceden tahmin eder.', active: ['pons', 'cerebellumhemi:R'], chains: [['precentral:L', 'pons', 'cerebellumhemi:R']], d: 4 },
      { title: 'Duyusal geri bildirim ve düzeltme', text: 'Kas ve eklem algılayıcıları kolun konumunu bildirir; görme de eli izler. Beyincik tahmin ile gerçeği karşılaştırır, dişli çekirdek ve talamus üzerinden motor kortekse düzeltme gönderir. El bardağı tam yerinden kavrar.', active: ['cerebellumhemi:R', 'dentate:R', 'thalamus:L', 'postcentral:L', 'precentral:L'], chains: [['handR', 'spinalcord', 'cerebellumhemi:R', 'dentate:R', 'thalamus:L', 'precentral:L'], ['handR', 'spinalcord', 'medulla', 'thalamus:L', 'postcentral:L']], d: 6 },
    ],
  },
  {
    id: 'hear', name: 'Bir sesi duyup kaynağına yönelme', short: 'İşitme',
    summary: 'Sol taraftan gelen bir ses iki kulağa farklı zamanda ulaşır; beyin sapı yönü hesaplar, korteks tanır, baş ve gözler sese döner.',
    stages: [
      { title: 'Ses dalgası sinyale dönüşür', text: 'Ses sol kulağa sağ kulaktan yaklaşık 0,5 ms önce ulaşır. İç kulaktaki salyangoz (koklea) titreşimi sinir sinyaline çevirir.', active: [], chains: [['earL', 'medulla'], ['earR', 'medulla']], d: 4 },
      { title: 'Beyin sapında yön hesabı', text: 'Pons ve omurilik soğanındaki işitme çekirdekleri (üst olive kompleksi) iki kulağın zaman ve şiddet farkını karşılaştırır.', active: ['medulla', 'pons'], chains: [['medulla', 'pons', 'inferiorcolliculus']], d: 4 },
      { title: 'Alt kolikulus ve talamus', text: 'Alt kolikulus ses haritasını çıkarır; bilgi iç dizsi cisimden (MGN) her iki işitme korteksine iletilir.', active: ['inferiorcolliculus', 'mgn:L', 'mgn:R'], chains: [['inferiorcolliculus', 'mgn:L', 'transversetemporal:L'], ['inferiorcolliculus', 'mgn:R', 'transversetemporal:R']], d: 4.5 },
      { title: 'Sesi tanımak', text: 'Birincil işitme korteksi perdeyi ve ritmi çözer; üst şakak girusu sesin ne olduğunu tanır (bir kapı zili).', active: ['transversetemporal:L', 'transversetemporal:R', 'superiortemporal:R', 'superiortemporal:L'], chains: [['transversetemporal:R', 'superiortemporal:R'], ['transversetemporal:L', 'superiortemporal:L']], d: 4 },
      { title: 'Baş ve gözler sese döner', text: 'Alt kolikulus üst kolikulusa ses haritasını gönderir; üst kolikulus ve frontal göz alanı gözleri ve başı sola çevirir.', active: ['superiorcolliculus', 'caudalmiddlefrontal:R'], chains: [['inferiorcolliculus', 'superiorcolliculus', 'spinalcord', 'legs'], ['superiorparietal:R', 'caudalmiddlefrontal:R', 'superiorcolliculus']], d: 5 },
    ],
  },
  {
    id: 'touch', name: 'Dokunmayı algılama', short: 'Dokunma',
    summary: 'Sağ işaret parmağına dokunulduğunda sinyal omurilikten yükselir, omurilik soğanında karşıya geçer, talamustan sol duyu korteksine ulaşır.',
    stages: [
      { title: 'Deride algılama', text: 'Parmak ucundaki mekanoreseptörler basıncı ve titreşimi sinyale çevirir.', active: [], chains: [['handR', 'spinalcord']], d: 3.5 },
      { title: 'Omurilikte yükselme', text: 'Hassas dokunma lifleri omuriliğin arka kolonlarında aynı tarafta yukarı çıkar.', active: ['spinalcord'], chains: [['spinalcord', 'medulla']], d: 3.5 },
      { title: 'Omurilik soğanında çaprazlaşma', text: 'Lifler omurilik soğanındaki kuneat çekirdekte aktarılır ve karşı tarafa geçer (medial lemniskus).', active: ['medulla'], chains: [['medulla', 'pons', 'midbrain', 'thalamus:L']], d: 4.5 },
      { title: 'Talamusta aktarım', text: 'Sol talamusun VPL çekirdeği bilgiyi birincil somatosensoriyel kortekse iletir.', active: ['thalamus:L'], chains: [['thalamus:L', 'postcentral:L']], d: 3.5 },
      { title: 'Bilinçli algı', text: 'Sol arka merkezî girusun el bölgesi dokunmanın yerini ve niteliğini algılar; üst parietal lob nesnenin biçimini çıkarır.', active: ['postcentral:L', 'superiorparietal:L', 'supramarginal:L'], chains: [['postcentral:L', 'superiorparietal:L'], ['postcentral:L', 'supramarginal:L']], d: 5 },
    ],
  },
  {
    id: 'move', name: 'İstemli olarak eli hareket ettirme', short: 'Hareket',
    summary: 'Sağ elinizi kaldırmaya karar vermenizden kasların kasılmasına kadar: frontal planlama, bazal çekirdek seçimi, kortikospinal iletim.',
    stages: [
      { title: 'Karar ve hedef', text: 'Prefrontal korteks eli kaldırma hedefini belirler.', active: ['rostralmiddlefrontal:L'], chains: [['rostralmiddlefrontal:L', 'superiorfrontal:L']], d: 3.5 },
      { title: 'Plan ve dizilim', text: 'Ek motor alan ve premotor korteks hareket dizisini hazırlar. Bu etkinlik hareketten yaklaşık yarım saniye önce başlar (hazırlık potansiyeli).', active: ['superiorfrontal:L', 'caudalmiddlefrontal:L'], chains: [['superiorfrontal:L', 'caudalmiddlefrontal:L']], d: 4 },
      { title: 'Bazal çekirdek kapısı', text: 'Striatum (putamen) planı seçer; soluk kürenin talamus üzerindeki freni kalkar, talamus motor korteksi "geç" diye uyarır.', active: ['putamen:L', 'pallidum:L', 'thalamus:L', 'nigra:L'], chains: [['caudalmiddlefrontal:L', 'putamen:L', 'pallidum:L', 'thalamus:L', 'precentral:L'], ['nigra:L', 'putamen:L']], d: 5 },
      { title: 'Birincil motor korteks ateşler', text: 'Sol ön merkezî girusun el bölgesindeki V. katman piramidal nöronlar aksiyon potansiyeli üretir.', active: ['precentral:L'], chains: [['precentral:L', 'midbrain']], d: 3.5 },
      { title: 'Kortikospinal yol', text: 'Sinyal iç kapsül → beyin sapları → pons → omurilik soğanı piramitleri (çaprazlaşma) → omurilik boyunca iner.', active: ['midbrain', 'pons', 'medulla', 'spinalcord'], chains: [['midbrain', 'pons', 'medulla', 'spinalcord']], d: 4.5 },
      { title: 'Kaslar kasılır', text: 'Omuriliğin ön boynuzundaki motor nöronlar kol ve el kaslarına komutu iletir; asetilkolin kas lifini kasar. Beyincik hareketi eşzamanlı olarak düzeltir.', active: ['spinalcord', 'cerebellumhemi:R'], chains: [['spinalcord', 'armR', 'handR'], ['pons', 'cerebellumhemi:R', 'dentate:R', 'thalamus:L']], d: 5 },
    ],
  },
  {
    id: 'speech', name: 'Konuşulan bir sözü anlayıp yanıt verme', short: 'Dil',
    summary: '"Saat kaç?" sorusunu duyup "Üç" diye yanıt verirken sol yarım küredeki dil ağı adım adım çalışır.',
    stages: [
      { title: 'Sesleri duymak', text: 'Konuşma sesi işitme yolundan her iki birincil işitme korteksine ulaşır.', active: ['transversetemporal:L', 'mgn:L'], chains: [['earL', 'medulla', 'inferiorcolliculus', 'mgn:L', 'transversetemporal:L'], ['earR', 'medulla']], d: 4.5 },
      { title: 'Kelimeleri tanımak (Wernicke)', text: 'Sol üst şakak girusunun arka kısmı ses akışını kelimelere ayırır ve anlamlarına ulaşır.', active: ['superiortemporal:L', 'bankssts:L', 'middletemporal:L'], chains: [['transversetemporal:L', 'superiortemporal:L', 'middletemporal:L']], d: 4.5 },
      { title: 'Anlamı birleştirmek', text: 'Açısal girus ve orta şakak girusu cümlenin anlamını kurar; prefrontal korteks uygun yanıtı seçer.', active: ['inferiorparietal:L', 'middletemporal:L', 'parstriangularis:L'], chains: [['superiortemporal:L', 'inferiorparietal:L'], ['middletemporal:L', 'parstriangularis:L']], d: 4.5 },
      { title: 'Yanıtı kurmak (Broca)', text: 'Ark demeti bilgiyi Broca alanına taşır; burada kelimeler dilbilgisine uygun sıraya konur ve konuşma hareketi planlanır.', active: ['parsopercularis:L', 'parstriangularis:L', 'supramarginal:L'], chains: [['superiortemporal:L', 'supramarginal:L', 'parsopercularis:L']], d: 4.5 },
      { title: 'Söylemek', text: 'Motor korteksin yüz–dil–gırtlak bölgesi komutu beyin sapındaki kafa siniri çekirdeklerine gönderir; dudaklar, dil ve ses telleri "Üç" der.', active: ['precentral:L', 'precentral:R', 'pons', 'medulla'], chains: [['parsopercularis:L', 'precentral:L', 'pons', 'medulla', 'face']], d: 5 },
    ],
  },
  {
    id: 'balance', name: 'Dengeyi koruma', short: 'Denge',
    summary: 'Ayakta dururken hafifçe sağa yalpaladığınızda iç kulak, beyincik ve beyin sapı bir saniyeden kısa sürede duruşu düzeltir.',
    stages: [
      { title: 'Eğilmenin algılanması', text: 'İç kulaktaki yarım daire kanalları ve otolit organlar başın eğildiğini algılar; kas ve eklem algılayıcıları da gövdenin konumunu bildirir.', active: [], chains: [['innerEar', 'medulla'], ['body', 'spinalcord']], d: 4 },
      { title: 'Vestibüler çekirdekler', text: 'Pons–omurilik soğanı sınırındaki vestibüler çekirdekler denge bilgisini toplar.', active: ['medulla', 'pons'], chains: [['medulla', 'vermis'], ['spinalcord', 'vermis']], d: 4 },
      { title: 'Beyincik karşılaştırır', text: 'Vermis ve flokulonodüler lob beklenen duruş ile gerçek duruşu karşılaştırır ve düzeltme sinyali üretir.', active: ['vermis', 'cerebellumhemi:L', 'cerebellumhemi:R'], chains: [['vermis', 'medulla']], d: 4.5 },
      { title: 'Refleks düzeltme', text: 'Vestibülospinal yollar gövde ve bacak kaslarını kasar; göz kasları görüntüyü sabit tutar (vestibülo-oküler refleks).', active: ['medulla', 'spinalcord', 'midbrain'], chains: [['medulla', 'spinalcord', 'legs'], ['medulla', 'midbrain']], d: 4.5 },
      { title: 'Bilinçli farkındalık', text: 'Bilgi talamus üzerinden kortekse de ulaşır; yalpaladığınızı ancak düzeltme başladıktan sonra fark edersiniz.', active: ['thalamus:L', 'thalamus:R', 'postcentral:L', 'insula:R'], chains: [['vermis', 'thalamus:R', 'postcentral:R']], d: 4 },
    ],
  },
  {
    id: 'memory', name: 'Yeni bir anı oluşturma', short: 'Bellek',
    summary: 'Yeni tanıştığınız birinin adını ve yüzünü hatırlamak için bilgi korteksten hipokampusa akar, orada bağlanır ve zamanla kortekse kalıcı olarak yerleşir.',
    stages: [
      { title: 'Deneyim kortekste işlenir', text: 'Yüz iğsi giruste, ses ve ad üst şakak girusunda, ortam parahipokampal girusta işlenir.', active: ['fusiform:R', 'superiortemporal:L', 'parahippocampal:L'], chains: [['fusiform:R', 'parahippocampal:R'], ['superiortemporal:L', 'entorhinal:L']], d: 4.5 },
      { title: 'Entorinal kapı', text: 'Entorinal korteks farklı duyulardan gelen bilgiyi ortak bir koda çevirip hipokampusa gönderir.', active: ['entorhinal:L', 'entorhinal:R', 'parahippocampal:L'], chains: [['parahippocampal:L', 'entorhinal:L', 'hippocampus:L'], ['parahippocampal:R', 'entorhinal:R', 'hippocampus:R']], d: 4.5 },
      { title: 'Hipokampus bağlar', text: 'Dişli girus → CA3 → CA1 devresi yüzü, adı ve ortamı tek bir olayda birleştirir. Sinapslar güçlenir (uzun süreli güçlenme).', active: ['hippocampus:L', 'hippocampus:R'], chains: [['hippocampus:L', 'hippocampus:L']], d: 5 },
      { title: 'Duygusal etiket', text: 'Tanışma heyecanlıysa amigdala hipokampusun kaydını güçlendirir.', active: ['amygdala:L', 'amygdala:R', 'hippocampus:L'], chains: [['amygdala:L', 'hippocampus:L'], ['amygdala:R', 'hippocampus:R']], d: 4 },
      { title: 'Papez devresi', text: 'Hipokampus çıktısı forniks ile hipotalamusun memeli cisimlerine, oradan talamusun ön çekirdeğine ve kuşak korteksine döner.', active: ['fornix', 'hypothalamus', 'thalamus:L', 'posteriorcingulate:L'], chains: [['hippocampus:L', 'fornix', 'hypothalamus', 'thalamus:L', 'posteriorcingulate:L', 'parahippocampal:L']], d: 5.5 },
      { title: 'Uykuda pekiştirme', text: 'Uyku sırasında hipokampus olayı tekrar oynatır; anı zamanla temporal ve prefrontal kortekse kalıcı olarak yerleşir.', active: ['hippocampus:L', 'medialorbitofrontal:L', 'middletemporal:L', 'temporalpole:L'], chains: [['hippocampus:L', 'entorhinal:L', 'middletemporal:L'], ['hippocampus:L', 'medialorbitofrontal:L']], d: 5 },
    ],
  },
  {
    id: 'breath', name: 'Solunumu düzenleme', short: 'Solunum',
    summary: 'Siz düşünmeden her 4–5 saniyede bir nefes alırsınız: omurilik soğanı ritmi üretir, pons düzenler, kandaki CO₂ hızı ayarlar.',
    stages: [
      { title: 'Ritim üreteci', text: 'Omurilik soğanındaki pre-Bötzinger kompleksi kendiliğinden ritmik etkinlik üretir: solunumun "kalp pili".', active: ['medulla'], chains: [['medulla', 'medulla']], d: 4 },
      { title: 'Diyaframa komut', text: 'Sinyal omurilikten (boyun 3–5. segmentler) frenik sinirle diyaframa iner; diyafram kasılır, hava akciğerlere dolar.', active: ['medulla', 'spinalcord'], chains: [['medulla', 'spinalcord', 'lungs']], d: 4.5 },
      { title: 'Pons ritmi yumuşatır', text: 'Ponstaki solunum grubu soluk alma ile verme arasındaki geçişi düzenler.', active: ['pons', 'medulla'], chains: [['pons', 'medulla']], d: 3.5 },
      { title: 'Kimyasal geri bildirim', text: 'Merdiven çıkınca kandaki CO₂ artar. Omurilik soğanındaki merkezi ve şah damarındaki çevresel algılayıcılar bunu fark eder; soluk derinleşir ve hızlanır.', active: ['medulla'], chains: [['chemo', 'medulla'], ['medulla', 'spinalcord', 'lungs']], d: 5 },
      { title: 'İstemli ve duygusal kontrol', text: 'Nefesinizi tutabilir ya da şarkı söylerken ayarlayabilirsiniz: motor korteks beyin sapını geçici olarak geçersiz kılar. Korkuda amigdala ve hipotalamus solunumu hızlandırır.', active: ['precentral:L', 'precentral:R', 'amygdala:R', 'hypothalamus'], chains: [['precentral:L', 'medulla'], ['amygdala:R', 'hypothalamus', 'medulla']], d: 5 },
    ],
  },
  {
    id: 'csf', name: 'Beyin omurilik sıvısının dolaşımı', short: 'BOS',
    summary: 'Koroid pleksusta üretilen BOS karıncıklardan geçerek beyin çevresine çıkar ve toplardamar sinüslerine emilir. Bir tam döngü birkaç saat sürer.',
    stages: [
      { title: 'Üretim: yan karıncıklar', text: 'Yan karıncıklardaki koroid pleksus kandan süzülen berrak sıvıyı (günde ~500 ml) üretir.', active: ['latventricle:L', 'latventricle:R'], chains: [['latventricle:L', 'thirdventricle'], ['latventricle:R', 'thirdventricle']], d: 4.5 },
      { title: 'Monro delikleri → üçüncü karıncık', text: 'Sıvı interventriküler deliklerden ara beynin ortasındaki üçüncü karıncığa geçer.', active: ['thirdventricle'], chains: [['thirdventricle', 'aqueduct']], d: 4 },
      { title: 'Beyin su kemeri', text: 'Orta beyindeki dar kanal sıvıyı dördüncü karıncığa taşır. Burası dolaşımın en dar noktasıdır.', active: ['aqueduct'], chains: [['aqueduct', 'fourthventricle']], d: 4 },
      { title: 'Dördüncü karıncıktan çıkış', text: 'Luschka ve Magendie delikleri sıvıyı beyin ve omurilik çevresindeki subaraknoid aralığa verir.', active: ['fourthventricle'], chains: [['fourthventricle', 'spinalcord'], ['fourthventricle', 'vermis']], d: 4.5 },
      { title: 'Emilim', text: 'BOS beynin yüzeyini dolaşır ve üstteki araknoid granülasyonlardan sagital sinüse, oradan kana geçer.', active: [], chains: [['vermis', 'precuneus:L', 'sinus'], ['spinalcord', 'sinus']], d: 5 },
    ],
  },
];
