/* First run only: asks for the figures the sums depend on. */
function welcome() {
  set.fav = '';                                       /* no brand until they choose one */
  $('w-fav').innerHTML = '<option value="">None</option>' + ['Applegreen', 'Asda', 'BP', 'Esso', 'Gulf', 'Jet', 'Morrisons', 'Sainsburys', 'Shell', 'Tesco', 'Texaco'].map(b => `<option>${b}</option>`).join('');
  $('welcome').hidden = false; document.body.style.overflow = 'hidden';
  $('w-go').onclick = () => {
    const mpg = +$('w-mpg').value, litres = +$('w-litres').value, bad = t => { $('w-msg').textContent = t; };
    if (!(mpg >= 10 && mpg <= 100)) return bad('Miles per gallon should be between 10 and 100.');
    if (!(litres >= 5 && litres <= 150)) return bad('Litres should be between 5 and 150.');
    set.fuel = +$('w-fuel').value; set.fav = $('w-fav').value;
    if (set.fuel === 2) { set.cmpg = mpg; set.clitres = litres; } else { set.mpg = mpg; set.litres = litres; }
    store.set('set', set);
    for (const k of ['mpg', 'litres', 'cmpg', 'clitres']) $(k).value = set[k];
    useFuel(); brands(); fuelButtons(); view = null; $('out').innerHTML = '';
    $('welcome').hidden = true; document.body.style.overflow = ''; scrollTo(0, 0);
  };
}
