export interface HeroSlideItem {
  id: string;
  src: string;
  alt: string;
  objectPosition: string;
}

export const HERO_SLIDE_INTERVAL_MS = 10_000;

export const OVERVIEW_HERO_SLIDES: readonly HeroSlideItem[] = [
  {
    id: 'hl-01',
    src: '/assets/aistudio/69708df908dcb36fd5a11c0f_971c8dbc.jpg',
    alt: 'Pa-nô chào mừng Đại hội XIV và người dân xã Hướng Lập',
    objectPosition: '50% 35%',
  },
  {
    id: 'hl-02',
    src: '/assets/aistudio/110427bi-thu-dang-uy-xa-huong-lap-quang-tri-1103_02e2e9ce.webp',
    alt: 'Hội nghị báo cáo nhanh kết quả Đại hội XIV tại Đảng bộ xã Hướng Lập',
    objectPosition: '50% 22%',
  },
  {
    id: 'hl-03',
    src: '/assets/aistudio/114151dsc04211-1139_cb91f509.jpg',
    alt: 'Toàn cảnh trung tâm xã Hướng Lập giữa núi rừng Quảng Trị',
    objectPosition: '50% 50%',
  },
  {
    id: 'hl-04',
    src: '/assets/aistudio/697091cc08dcb36fd5a11c3a_b769a9b2.jpg',
    alt: 'Cán bộ cơ sở xã Hướng Lập trong trang phục truyền thống',
    objectPosition: '50% 22%',
  },
  {
    id: 'hl-05',
    src: '/assets/aistudio/556833625_818966227188403_6378466848613025280_n_6de89012.jpg',
    alt: 'Cung đường đèo uốn lượn qua núi rừng xã Hướng Lập',
    objectPosition: '50% 52%',
  },
  {
    id: 'hl-06',
    src: '/assets/aistudio/556951735_818966040521755_3395377861102752124_n_671c0ee3.jpg',
    alt: 'Đường đèo Sa Mù nhìn từ trên cao',
    objectPosition: '50% 54%',
  },
  {
    id: 'hl-07',
    src: '/assets/aistudio/557424678_818966387188387_6458121511904701399_n_da53b7db.jpg',
    alt: 'Khúc cua đèo xanh mượt giữa đại ngàn Hướng Lập',
    objectPosition: '50% 45%',
  },
  {
    id: 'hl-08',
    src: '/assets/aistudio/557738785_818966030521756_5017008262159479572_n_40c83225.jpg',
    alt: 'Rừng núi Hướng Lập và tuyến đường đèo trong nắng sớm',
    objectPosition: '50% 48%',
  },
  {
    id: 'hl-09',
    src: '/assets/aistudio/557840322_818966087188417_7803614609425207021_n_dae86f03.jpg',
    alt: 'Bình minh vàng trên triền đồi Hướng Lập',
    objectPosition: '50% 55%',
  },
  {
    id: 'hl-10',
    src: '/assets/aistudio/558164965_818966253855067_1441291884027131909_n_97d49864.jpg',
    alt: 'Thác nước ẩn mình giữa rừng già Hướng Lập',
    objectPosition: '50% 58%',
  },
  {
    id: 'hl-11',
    src: '/assets/aistudio/558185034_818966033855089_246688170250335573_n_9bc87f9f.jpg',
    alt: 'Bản làng yên bình nép dưới chân núi xã Hướng Lập',
    objectPosition: '50% 54%',
  },
  {
    id: 'hl-12',
    src: '/assets/aistudio/558544838_818966273855065_7669198270249078817_n_7a2f06a2.jpg',
    alt: 'Sương mù giăng phủ đỉnh núi rừng Hướng Lập',
    objectPosition: '50% 62%',
  },
  {
    id: 'hl-13',
    src: '/assets/aistudio/559003278_818966320521727_7974856336252710032_n_2128f8a6.jpg',
    alt: 'Biển chỉ dẫn Đèo Sa Mù chiều dài 19,8 km',
    objectPosition: '50% 38%',
  },
  {
    id: 'hl-14',
    src: '/assets/aistudio/559710570_818966220521737_8791321262855613317_n_a4c4ca2f.jpg',
    alt: 'Tuyến đường giao thông qua hết Đèo Sa Mù',
    objectPosition: '50% 45%',
  },
  {
    id: 'hl-15',
    src: '/assets/aistudio/deo-sa-mu-8_b1e4dc79.jpg',
    alt: 'Biển mây bồng bềnh trên đỉnh Đèo Sa Mù',
    objectPosition: '50% 48%',
  },
  {
    id: 'hl-16',
    src: '/assets/aistudio/dsc05601_20260131163750_6431c3c6.webp',
    alt: 'Phiên chợ 0 đồng Xuân Bính Ngọ 2026 tại xã Hướng Lập',
    objectPosition: '50% 56%',
  },
  {
    id: 'hl-17',
    src: '/assets/aistudio/images__1__94cb2287.jpg',
    alt: 'Toàn cảnh Đèo Sa Mù giữa đại ngàn Trường Sơn',
    objectPosition: '50% 42%',
  },
  {
    id: 'hl-18',
    src: '/assets/aistudio/images__2__155935f2.jpg',
    alt: 'Thác nước trong xanh giữa rừng nguyên sinh Hướng Lập',
    objectPosition: '50% 50%',
  },
  {
    id: 'hl-19',
    src: '/assets/aistudio/images__3__b478adbe.jpg',
    alt: 'Cảnh quan thác nước sinh thái xã Hướng Lập',
    objectPosition: '50% 52%',
  },
  {
    id: 'hl-20',
    src: '/assets/aistudio/images__4__873d2238.jpg',
    alt: 'Trụ sở Đảng ủy và UBMT Tổ quốc Việt Nam xã Hướng Lập',
    objectPosition: '50% 42%',
  },
  {
    id: 'hl-21',
    src: '/assets/aistudio/images__5__b7f49209.jpg',
    alt: 'Giao lưu văn hóa cồng chiêng ngày hội biên phòng xã Hướng Lập',
    objectPosition: '50% 42%',
  },
  {
    id: 'hl-22',
    src: '/assets/aistudio/images_5ba56fb3.jpg',
    alt: 'Hoạt động an sinh chăm lo trẻ em vùng cao Hướng Lập',
    objectPosition: '50% 26%',
  },
  {
    id: 'hl-23',
    src: '/assets/aistudio/lang-nghia-tinh-son-hai-nhin-tu-tren-cao-voi-nhung-mai-nha-va-he-thong-ruong-bac-thanganh-thanh-loc-1744034753028334780132-0-145-1080-1873-crop-1744035911719822074342_57759e9e.webp',
    alt: 'Làng nghĩa tình Sơn Hải nhìn từ trên cao',
    objectPosition: '50% 46%',
  },
  {
    id: 'hl-24',
    src: '/assets/aistudio/son-hai-2-17239630661102086918046-58-95-1125-1800-crop-17240311465481481322570_07abade5.webp',
    alt: 'Những mái nhà mới khang trang tại khu tái định cư Sơn Hải',
    objectPosition: '50% 50%',
  },
];

/**
 * Fisher-Yates shuffle returning a new randomized copy of all slides.
 * Optionally ensures the first slide does not repeat `avoidFirstId` when cycling.
 */
export function shuffleHeroSlides(
  slides: readonly HeroSlideItem[],
  avoidFirstId?: string,
  rng: () => number = Math.random
): HeroSlideItem[] {
  const copy = [...slides];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  if (avoidFirstId && copy.length > 1 && copy[0].id === avoidFirstId) {
    const swapIndex = 1 + Math.floor(rng() * (copy.length - 1));
    const tmp = copy[0];
    copy[0] = copy[swapIndex];
    copy[swapIndex] = tmp;
  }
  return copy;
}
